import { describe, expect, test } from "bun:test";
import {
  All,
  AponiaError,
  Body,
  Context,
  Controller,
  Controller as ControllerDecorator,
  Cookie,
  Get,
  Headers,
  HostParam,
  HttpError,
  HttpStatus,
  Injectable,
  Ip,
  Module,
  Param,
  Post,
  Query,
  Req,
  ResponseSettings,
  State,
  Sse,
  UseGuards,
  Validation,
  createParamDecorator,
  type CanActivate,
  type CompiledRoute,
  type ExecutionContext,
  type InferValidatorOutput,
  type RouteContext,
} from "@aponiajs/common";
import { AponiaFactory, sse } from "@aponiajs/platform-elysia";
import { t } from "elysia";
import { z } from "zod";
import { McpModule, Tool, type McpModuleOptions } from "../index.ts";
import { autoExposedPlans } from "../discovery/mcp-auto-expose.ts";
import { invokeMcpPrimitive } from "../execution/mcp-invoker.ts";
import type { McpContext } from "../interfaces/mcp-context.interface.ts";
import { readMcpRuntime } from "../transport/mcp-runtime.ts";
import { resolveMcpOptions } from "./mcp-options.ts";

const endpoint = "http://localhost:3000/mcp";
const token = "test-token";

function jsonRpc(body: unknown, init: RequestInit = {}): Request {
  const headers = new globalThis.Headers(init.headers);
  headers.set("content-type", "application/json");
  headers.set("accept", "application/json, text/event-stream");
  const { headers: ignored, ...rest } = init;
  void ignored;
  return new Request(endpoint, {
    method: "POST",
    body: JSON.stringify(body),
    ...rest,
    headers,
  });
}

function initializeBody(): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1.0.0" },
    },
  };
}

async function payloadOf(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (response.headers.get("content-type")?.includes("text/event-stream")) {
    const data = text
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => line.slice(6))
      .join("\n");
    return JSON.parse(data) as Record<string, unknown>;
  }
  return JSON.parse(text) as Record<string, unknown>;
}

async function callTool(
  application: Awaited<ReturnType<typeof AponiaFactory.create>>,
  id: number,
  name: string,
  arguments_: Record<string, unknown>,
  init: RequestInit = {},
): Promise<Record<string, unknown>> {
  const called = await application.handle(
    jsonRpc(
      {
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: arguments_ },
      },
      init,
    ),
  );
  return await payloadOf(called);
}

function toolText(payload: Record<string, unknown>): string {
  const result = payload.result as { content: readonly { text: string }[] };
  return result.content[0]?.text ?? "";
}

function toolNames(payload: Record<string, unknown>): string[] {
  const result = payload.result as { tools: readonly { name: string }[] };
  return result.tools.map((tool) => tool.name);
}

async function listTools(
  application: Awaited<ReturnType<typeof AponiaFactory.create>>,
): Promise<string[]> {
  const listed = await application.handle(jsonRpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }));
  return toolNames(await payloadOf(listed));
}

const createCatSchema = z.object({ name: z.string().min(1) });
const searchCatsSchema = z.object({ term: z.string().min(1) });

/* oxlint-disable typescript/no-unsafe-declaration-merging -- Validation models are metadata tokens for plain objects; Aponia never constructs them. */
@Validation(createCatSchema)
class CreateCat {}
interface CreateCat extends InferValidatorOutput<typeof createCatSchema> {}

@Validation(searchCatsSchema)
class SearchCats {}
interface SearchCats extends InferValidatorOutput<typeof searchCatsSchema> {}
/* oxlint-enable typescript/no-unsafe-declaration-merging */

@Injectable()
class ApiKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const platform = context.switchToHttp().getRequest() as { request?: Request };
    return platform?.request?.headers.get("authorization") === `Bearer ${token}`;
  }
}

@Controller("cats")
class CatsController {
  @Get("/")
  findAll(): readonly string[] {
    return ["tom", "felix"];
  }

  @Get("search", { query: SearchCats })
  search(@Query() query: SearchCats): string {
    return `found:${query.term}`;
  }

  @Get(":id")
  @UseGuards(ApiKeyGuard)
  findOne(@Param("id") id: string): string {
    return `cat-${id}`;
  }

  @Post("/", { body: CreateCat })
  create(@Body() body: CreateCat): { id: string; name: string } {
    return { id: "new", name: body.name };
  }

  @Get("stream")
  @Sse()
  async stream() {
    return sse(
      (async function* () {
        yield sse({ event: "tick", data: "1" });
      })(),
    );
  }
}

@Controller("admin")
class AdminController {
  @Get("/")
  status(): string {
    return "ok";
  }
}

@Controller("guarded")
@UseGuards(ApiKeyGuard)
class GuardedController {
  @Get("/")
  status(): string {
    return "guarded-ok";
  }
}

async function createAutoExposeApp(options: McpModuleOptions) {
  const mcp = McpModule.forRoot(options);

  @Module({
    imports: [mcp],
    controllers: [CatsController, AdminController, GuardedController],
    providers: [ApiKeyGuard],
  })
  class TestModule {}

  return await AponiaFactory.create(TestModule, { logger: false });
}

/** Boots one module and answers the error the boot throws, if it throws. */
async function bootFailure(
  controllers: readonly unknown[],
  options: McpModuleOptions,
): Promise<AponiaError | undefined> {
  const mcp = McpModule.forRoot(options);

  @Module({
    imports: [mcp],
    controllers: [...controllers] as never,
    providers: [ApiKeyGuard],
  })
  class TestModule {}

  try {
    await AponiaFactory.create(TestModule, { logger: false });
  } catch (error) {
    return error as AponiaError;
  }
  return undefined;
}

// A Standard Schema validator that validates but cannot describe its shape:
// its `jsonSchema` hook throws, so the shape stays unknown and the input
// stays open instead of failing the boot.
const undescribedValidator = {
  "~standard": {
    version: 1 as const,
    vendor: "test",
    validate: (value: unknown) => ({ value }),
    jsonSchema: {
      input: (): Record<string, unknown> => {
        throw new Error("cannot describe");
      },
      output: (): Record<string, unknown> => ({}),
    },
  },
};

/* oxlint-disable typescript/no-unsafe-declaration-merging -- Validation models are metadata tokens for plain objects; Aponia never constructs them. */
@Validation(undescribedValidator as never)
class LooseQuery {}
@Validation(undescribedValidator as never)
class LooseBody {}

const tbQuerySchema = t.Object({ term: t.String() });
@Validation(tbQuerySchema)
class TbQuery {}
interface TbQuery extends InferValidatorOutput<typeof tbQuerySchema> {}

const tenantHeadersSchema = t.Object({ "x-tenant": t.String({ minLength: 2 }) });
@Validation(tenantHeadersSchema)
class TenantHeaders {}
interface TenantHeaders extends InferValidatorOutput<typeof tenantHeadersSchema> {}

const sessionCookieSchema = z.object({ session: z.string().min(1) });
@Validation(sessionCookieSchema)
class SessionCookie {}
interface SessionCookie extends InferValidatorOutput<typeof sessionCookieSchema> {}

const idParamsSchema = z.object({ id: z.string().min(1) });
@Validation(idParamsSchema)
class IdParams {}
interface IdParams extends InferValidatorOutput<typeof idParamsSchema> {}
/* oxlint-enable typescript/no-unsafe-declaration-merging */

const Tenant = createParamDecorator((_data: unknown, context: RouteContext) => {
  return context.headers["x-tenant"];
});

@Controller("bindings")
class BindingsController {
  @Get("context/:id")
  readContext(context: RouteContext): string {
    return String(context.params.id ?? "none");
  }

  @Get("explicit")
  readExplicit(@Context() context: RouteContext): string {
    return context.path;
  }

  @Get("tenant")
  readTenant(@Headers("x-tenant") tenant: string | undefined): string {
    return tenant ?? "none";
  }

  @Get("tenant-strict", { headers: TenantHeaders })
  readTenantStrict(@Headers("x-tenant") tenant: string | undefined): string {
    return tenant ?? "none";
  }

  @Get("session")
  readSession(@Cookie("session") session: string | undefined): string {
    return session ?? "none";
  }

  @Get("session-strict", { cookie: SessionCookie })
  readSessionStrict(@Cookie("session") session: string | undefined): string {
    return session ?? "none";
  }

  @Get("cookies")
  readCookies(@Cookie() cookies: Record<string, string | undefined>): string {
    return JSON.stringify(cookies);
  }

  @Get("host")
  readHost(@HostParam() host: string | undefined): string {
    return host ?? "none";
  }

  @Get("method")
  readMethod(@Req() request: Request): string {
    return request.method;
  }

  @Get("store")
  readStore(@State() store: unknown): string {
    return JSON.stringify(store);
  }

  @Get("status")
  readStatus(@HttpStatus() status: unknown): string {
    return status === undefined ? "unset" : "set";
  }

  @Get("ip")
  readIp(@Ip() ip: unknown): string {
    return ip === undefined ? "no-ip" : "has-ip";
  }

  @Get("settings")
  readSettings(@ResponseSettings() set: unknown): string {
    return typeof set;
  }

  @Get("custom")
  readCustom(@Tenant() tenant: string | undefined): string {
    return tenant ?? "none";
  }

  @Post("who")
  who(@Body("name") name: string | undefined): string {
    return name ?? "anon";
  }

  @Post("loose-body", { body: LooseBody })
  readLooseBody(@Body() body: unknown): string {
    return JSON.stringify(body ?? null);
  }

  @Get("loose", { query: LooseQuery })
  readLoose(@Query() query: unknown): string {
    return JSON.stringify(query ?? null);
  }

  @Get("tb", { query: TbQuery })
  readTb(@Query() query: TbQuery): string {
    return query.term;
  }

  @Get("ping")
  ping(): string {
    return "pong";
  }

  @Get("param/:id", { params: IdParams })
  readParam(@Param("id") id: string): string {
    return `param-${id}`;
  }

  @All("any")
  readAny(@Req() request: Request): string {
    return request.method;
  }
}

async function createBindingsApp() {
  const mcp = McpModule.forRoot({
    name: "test",
    version: "1.0.0",
    autoExpose: { allow: [BindingsController] },
  });

  @Module({
    imports: [mcp],
    controllers: [BindingsController],
    providers: [ApiKeyGuard],
  })
  class TestModule {}

  return await AponiaFactory.create(TestModule, { logger: false });
}

describe("@aponiajs/mcp auto-expose", () => {
  test("exposes allowlisted controller routes as tools and nothing else", async () => {
    const application = await createAutoExposeApp({
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [CatsController] },
    });
    await application.handle(jsonRpc(initializeBody()));

    const names = await listTools(application);
    expect(names).toEqual(["cats.findAll", "cats.search", "cats.findOne", "cats.create"]);
    // A streaming route has no tool equivalent; a route outside the allowlist
    // has no primitive at all.
    expect(names).not.toContain("cats.stream");
    expect(names).not.toContain("admin.status");
    expect(names).not.toContain("guarded.status");

    await application.close();
  });

  test("calls an allowlisted route with no extra @Tool", async () => {
    const application = await createAutoExposeApp({
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [CatsController] },
    });
    await application.handle(jsonRpc(initializeBody()));

    const listed = await callTool(application, 2, "cats.findAll", {});
    expect(JSON.parse(toolText(listed)) as unknown).toEqual(["tom", "felix"]);

    const searched = await callTool(application, 3, "cats.search", { term: "tabby" });
    expect(toolText(searched)).toBe("found:tabby");

    const created = await callTool(application, 4, "cats.create", { name: "Whiskers" });
    expect(JSON.parse(toolText(created)) as unknown).toEqual({ id: "new", name: "Whiskers" });

    await application.close();
  });

  test("exposes nothing when autoExpose is unset", async () => {
    const application = await createAutoExposeApp({ name: "test", version: "1.0.0" });
    await application.handle(jsonRpc(initializeBody()));

    const listed = await application.handle(
      jsonRpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    );
    const payload = await payloadOf(listed);
    // With no tool registered the SDK answers no tools/list method at all.
    expect(payload.error).toEqual({ code: -32601, message: "Method not found" });

    await application.close();
  });

  test("refuses an unauthenticated call to a guarded route over HTTP", async () => {
    const application = await createAutoExposeApp({
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [CatsController, GuardedController] },
    });
    await application.handle(jsonRpc(initializeBody()));

    // A method-level guard and a class-level guard both refuse the call.
    const refusedMethod = await callTool(application, 2, "cats.findOne", { id: "42" });
    const refusedMethodResult = refusedMethod.result as {
      isError?: boolean;
      content: readonly { text: string }[];
    };
    expect(refusedMethodResult.isError).toBe(true);
    expect(refusedMethodResult.content[0]?.text).toContain("refused");

    const refusedClass = await callTool(application, 3, "guarded.status", {});
    const refusedClassResult = refusedClass.result as {
      isError?: boolean;
      content: readonly { text: string }[];
    };
    expect(refusedClassResult.isError).toBe(true);
    expect(refusedClassResult.content[0]?.text).toContain("refused");

    // The same call with the key the guard expects reaches the handler.
    const allowed = await callTool(
      application,
      4,
      "cats.findOne",
      { id: "42" },
      { headers: { authorization: `Bearer ${token}` } },
    );
    expect(toolText(allowed)).toBe("cat-42");

    await application.close();
  });

  test("throws 403 when a guard refuses a direct invocation", async () => {
    const application = await createAutoExposeApp({
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [CatsController] },
    });

    const runtime = readMcpRuntime(application);
    expect(runtime).toBeDefined();
    const plan = runtime?.plan.tools.find((tool) => tool.name === "cats.findOne");
    expect(plan).toBeDefined();
    if (plan === undefined || runtime === undefined) {
      await application.close();
      return;
    }

    const unauthenticated: McpContext = {
      kind: "tool",
      name: "cats.findOne",
      transport: "http",
      requestInfo: new Request("http://localhost:3000/mcp"),
    };
    let failure: unknown;
    try {
      await invokeMcpPrimitive(plan, runtime.container, { id: "42" }, unauthenticated);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(HttpError);
    expect((failure as HttpError).status).toBe(403);

    const authenticated: McpContext = {
      kind: "tool",
      name: "cats.findOne",
      transport: "http",
      requestInfo: new Request("http://localhost:3000/mcp", {
        headers: { authorization: `Bearer ${token}` },
      }),
    };
    expect(await invokeMcpPrimitive(plan, runtime.container, { id: "42" }, authenticated)).toBe(
      "cat-42",
    );

    await application.close();
  });

  test("answers a body validation failure as a tool error", async () => {
    const application = await createAutoExposeApp({
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [CatsController] },
    });
    await application.handle(jsonRpc(initializeBody()));

    const called = await callTool(application, 2, "cats.create", {});
    const result = called.result as {
      isError?: boolean;
      content: readonly { text: string }[];
    };
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Invalid arguments for tool cats.create");
    expect(result.content[0]?.text).toContain("did not match the route schema");

    await application.close();
  });

  test("refuses a duplicate tool name at boot", async () => {
    @Injectable()
    class CollidingTools {
      @Tool({ name: "cats.findAll" })
      findAll(): string {
        return "decorated";
      }
    }

    const mcp = McpModule.forRoot({
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [CatsController] },
    });

    @Module({
      imports: [mcp],
      controllers: [CatsController],
      providers: [ApiKeyGuard, CollidingTools],
    })
    class TestModule {}

    let failure: unknown;
    try {
      await AponiaFactory.create(TestModule, { logger: false });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(AponiaError);
    expect((failure as AponiaError).code).toBe("DUPLICATE_MCP_PRIMITIVE");
  });

  test("refuses a non-class allowlist entry", () => {
    let failure: unknown;
    try {
      McpModule.forRoot({
        name: "test",
        version: "1.0.0",
        autoExpose: { allow: ["cats"] as never },
      });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(AponiaError);
    expect((failure as AponiaError).code).toBe("INVALID_MCP_OPTIONS");
  });

  test("serves auto-exposed tools over Hono and H3", async () => {
    const [{ AponiaFactory: HonoFactory }, { AponiaFactory: H3Factory }] = await Promise.all([
      import("@aponiajs/platform-hono"),
      import("@aponiajs/platform-h3"),
    ]);

    for (const factory of [HonoFactory, H3Factory]) {
      const mcp = McpModule.forRoot({
        name: "test",
        version: "1.0.0",
        autoExpose: { allow: [CatsController] },
      });

      @Module({
        imports: [mcp],
        controllers: [CatsController],
        providers: [ApiKeyGuard],
      })
      class PlatformModule {}

      const application = await factory.create(PlatformModule, { logger: false });
      await application.handle(jsonRpc(initializeBody()));
      expect(await listTools(application)).toEqual([
        "cats.findAll",
        "cats.search",
        "cats.findOne",
        "cats.create",
      ]);
      await application.close();
    }
  });

  test("binds every parameter kind from the call", async () => {
    const application = await createBindingsApp();
    await application.handle(jsonRpc(initializeBody()));

    const context = await callTool(application, 2, "bindings.readContext", { id: "99" });
    expect(toolText(context)).toBe("99");

    const explicit = await callTool(application, 3, "bindings.readExplicit", {});
    expect(toolText(explicit)).toBe("/bindings/explicit");

    const tenant = await callTool(
      application,
      4,
      "bindings.readTenant",
      {},
      { headers: { "x-tenant": "acme" } },
    );
    expect(toolText(tenant)).toBe("acme");

    const session = await callTool(
      application,
      5,
      "bindings.readSession",
      {},
      { headers: { cookie: "session=abc" } },
    );
    expect(toolText(session)).toBe("abc");

    const cookies = await callTool(
      application,
      6,
      "bindings.readCookies",
      {},
      { headers: { cookie: "session=abc; bad; bad=%ZZ" } },
    );
    expect(JSON.parse(toolText(cookies)) as unknown).toEqual({ session: "abc", bad: "%ZZ" });

    const host = await callTool(application, 7, "bindings.readHost", {});
    expect(toolText(host)).toBe("localhost");

    const method = await callTool(application, 8, "bindings.readMethod", {});
    expect(toolText(method)).toBe("POST");

    const store = await callTool(application, 9, "bindings.readStore", {});
    expect(toolText(store)).toBe("{}");

    const status = await callTool(application, 10, "bindings.readStatus", {});
    expect(toolText(status)).toBe("unset");

    const ip = await callTool(application, 11, "bindings.readIp", {});
    expect(toolText(ip)).toBe("no-ip");

    const settings = await callTool(application, 12, "bindings.readSettings", {});
    expect(toolText(settings)).toBe("object");

    const custom = await callTool(
      application,
      13,
      "bindings.readCustom",
      {},
      { headers: { "x-tenant": "acme" } },
    );
    expect(toolText(custom)).toBe("acme");

    const who = await callTool(application, 14, "bindings.who", {});
    expect(toolText(who)).toBe("anon");

    const ping = await callTool(application, 15, "bindings.ping", {});
    expect(toolText(ping)).toBe("pong");

    const param = await callTool(application, 16, "bindings.readParam", { id: "7" });
    expect(toolText(param)).toBe("param-7");

    await application.close();
  });

  test("validates header and cookie slots from the call request", async () => {
    const application = await createBindingsApp();
    await application.handle(jsonRpc(initializeBody()));

    const tenant = await callTool(
      application,
      2,
      "bindings.readTenantStrict",
      {},
      { headers: { "x-tenant": "acme" } },
    );
    expect(toolText(tenant)).toBe("acme");

    const tenantMissing = await callTool(application, 3, "bindings.readTenantStrict", {});
    const tenantResult = tenantMissing.result as {
      isError?: boolean;
      content: readonly { text: string }[];
    };
    expect(tenantResult.isError).toBe(true);

    const session = await callTool(
      application,
      4,
      "bindings.readSessionStrict",
      {},
      { headers: { cookie: "session=abc" } },
    );
    expect(toolText(session)).toBe("abc");

    const sessionMissing = await callTool(application, 5, "bindings.readSessionStrict", {});
    const sessionResult = sessionMissing.result as {
      isError?: boolean;
      content: readonly { text: string }[];
    };
    expect(sessionResult.isError).toBe(true);

    await application.close();
  });

  test("folds unknown-shaped slot input into the slot it belongs to", async () => {
    const application = await createBindingsApp();
    await application.handle(jsonRpc(initializeBody()));

    const looseBody = await callTool(application, 2, "bindings.readLooseBody", { a: 1 });
    expect(JSON.parse(toolText(looseBody)) as unknown).toEqual({ a: 1 });

    const looseQuery = await callTool(application, 3, "bindings.readLoose", {
      term: "x",
      extra: 1,
    });
    expect(JSON.parse(toolText(looseQuery)) as unknown).toEqual({ term: "x", extra: 1 });

    const tb = await callTool(application, 4, "bindings.readTb", { term: "hi" });
    expect(toolText(tb)).toBe("hi");

    await application.close();
  });

  test("refuses unknown properties on a strictly described route", async () => {
    const application = await createAutoExposeApp({
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [CatsController] },
    });
    await application.handle(jsonRpc(initializeBody()));

    const called = await callTool(application, 2, "cats.create", { name: "x", extra: 1 });
    const result = called.result as {
      isError?: boolean;
      content: readonly { text: string }[];
    };
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Unknown properties");

    await application.close();
  });

  test("answers a missing path parameter as a tool error", async () => {
    const application = await createAutoExposeApp({
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [CatsController] },
    });
    await application.handle(jsonRpc(initializeBody()));

    const called = await callTool(application, 2, "cats.findOne", {});
    const result = called.result as {
      isError?: boolean;
      content: readonly { text: string }[];
    };
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Missing path parameter");

    await application.close();
  });

  test("answers a non-object input as a tool error", async () => {
    const application = await createAutoExposeApp({
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [CatsController] },
    });
    await application.handle(jsonRpc(initializeBody()));

    const called = await application.handle(
      jsonRpc({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "cats.findAll", arguments: "not-an-object" },
      }),
    );
    const payload = (await payloadOf(called)) as {
      result?: { isError?: boolean; content: readonly { text: string }[] };
      error?: { code: number; message: string };
    };
    // The SDK rejects arguments that are not an object before dispatch.
    expect(payload.error?.code).toBe(-32602);
    expect(payload.error?.message).toContain("expected record");

    await application.close();
  });

  test("calls a tool with no arguments field", async () => {
    const application = await createAutoExposeApp({
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [CatsController] },
    });
    await application.handle(jsonRpc(initializeBody()));

    const called = await application.handle(
      jsonRpc({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "cats.findAll" },
      }),
    );
    const payload = (await payloadOf(called)) as {
      result: { content: readonly { text: string }[] };
    };
    expect(JSON.parse(payload.result.content[0]?.text ?? "") as unknown).toEqual(["tom", "felix"]);

    await application.close();
  });

  test("refuses a route whose body schema is not an object schema", async () => {
    @Validation(z.string())
    class StringBody {}

    @Controller("strings")
    class StringsController {
      @Post("/", { body: StringBody })
      create(): string {
        return "string";
      }
    }

    const failure = await bootFailure([StringsController], {
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [StringsController] },
    });
    expect(failure?.code).toBe("INVALID_MCP_PRIMITIVE");
  });

  test("refuses a route whose query and body claim one property", async () => {
    const sharedSchema = z.object({ name: z.string() });

    @Validation(sharedSchema)
    class SharedQuery {}
    @Validation(sharedSchema)
    class SharedBody {}

    @Controller("shared")
    class SharedController {
      @Post("/", { query: SharedQuery, body: SharedBody })
      create(): string {
        return "shared";
      }
    }

    const failure = await bootFailure([SharedController], {
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [SharedController] },
    });
    expect(failure?.code).toBe("INVALID_MCP_PRIMITIVE");
  });

  test("refuses a route whose path parameter collides with a query property", async () => {
    @Validation(z.object({ id: z.string() }))
    class IdQuery {}

    @Controller("colliding")
    class CollidingController {
      @Get(":id", { query: IdQuery })
      read(@Param("id") id: string): string {
        return id;
      }
    }

    const failure = await bootFailure([CollidingController], {
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [CollidingController] },
    });
    expect(failure?.code).toBe("INVALID_MCP_PRIMITIVE");
  });

  test("refuses a params schema that names a property outside the path", async () => {
    @Validation(z.object({ id: z.string(), extra: z.string() }))
    class ParamsWithExtra {}

    @Controller("extra-params")
    class ExtraParamsController {
      @Get(":id", { params: ParamsWithExtra })
      read(@Param("id") id: string): string {
        return id;
      }
    }

    const failure = await bootFailure([ExtraParamsController], {
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [ExtraParamsController] },
    });
    expect(failure?.code).toBe("INVALID_MCP_PRIMITIVE");
  });

  test("refuses a controller with no name to derive a tool name from", async () => {
    @ControllerDecorator("ctrl")
    class Controller {
      @Get("/")
      list(): string {
        return "x";
      }
    }

    const failure = await bootFailure([Controller], {
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [Controller] },
    });
    expect(failure?.code).toBe("INVALID_MCP_PRIMITIVE");
  });

  test("refuses a method name that cannot be a tool name", async () => {
    @Controller("weird")
    class WeirdController {
      @Get("weird")
      ["weird name"](): string {
        return "x";
      }
    }

    const failure = await bootFailure([WeirdController], {
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [WeirdController] },
    });
    expect(failure?.code).toBe("INVALID_MCP_PRIMITIVE");
  });

  test("refuses a route whose validator kind is unknown", async () => {
    @Controller("bogus")
    class BogusController {
      @Post("/", { body: 42 as never })
      create(@Body() body: unknown): string {
        return String(body);
      }
    }

    const failure = await bootFailure([BogusController], {
      name: "test",
      version: "1.0.0",
      autoExpose: { allow: [BogusController] },
    });
    expect(failure?.code).toBe("INVALID_VALIDATION_MODEL");
  });

  test("refuses a controller without @Controller() metadata", () => {
    class NoDecoratorController {
      list(): string {
        return "x";
      }
    }

    const options = resolveMcpOptions(
      { name: "test", version: "1.0.0" },
      { autoExpose: { allow: [NoDecoratorController] } },
    );
    const module = {
      controllers: [
        {
          kind: "controller",
          token: NoDecoratorController,
          inject: [],
          useClass: NoDecoratorController,
        },
      ],
    } as never;
    expect(() => autoExposedPlans({} as never, module, options)).toThrow(AponiaError);
    try {
      autoExposedPlans({} as never, module, options);
    } catch (error) {
      expect((error as AponiaError).code).toBe("INVALID_CONTROLLER");
    }
  });

  test("refuses a decorated route that is not a method", () => {
    @ControllerDecorator("getter")
    class GetterController {
      @Get("/")
      thing(): string {
        return "x";
      }
    }

    const options = resolveMcpOptions(
      { name: "test", version: "1.0.0" },
      { autoExpose: { allow: [GetterController] } },
    );
    const module = {
      controllers: [
        {
          kind: "controller",
          token: GetterController,
          inject: [],
          useClass: GetterController,
        },
      ],
    } as never;
    const container = {
      // The resolved instance carries no callable handler for the route.
      instantiateController: () => ({ thing: "not a function" }),
    } as never;
    expect(() => autoExposedPlans(container, module, options)).toThrow(AponiaError);
    try {
      autoExposedPlans(container, module, options);
    } catch (error) {
      expect((error as AponiaError).code).toBe("INVALID_MCP_PRIMITIVE");
    }
  });

  test("splits leftover input by the handler's parameter kinds", async () => {
    const { normalizeAutoExposeInput, planRouteInput } =
      await import("../discovery/mcp-auto-expose.ts");

    const looseParams = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: (value: unknown) => ({ value }),
        jsonSchema: {
          input: (): Record<string, unknown> => {
            throw new Error("cannot describe");
          },
          output: (): Record<string, unknown> => ({}),
        },
      },
    };

    const getRoute = {
      method: "GET",
      path: "/things/:id",
      propertyKey: "get",
      parameters: [],
      schema: { params: looseParams },
      declaredParameterCount: 0,
    } as unknown as CompiledRoute;
    const getPlan = planRouteInput(getRoute);
    const got = await normalizeAutoExposeInput({ id: "7", extra: "x" }, getRoute, getPlan);
    expect(got.params).toEqual({ id: "7" });
    expect(got.query).toEqual({ extra: "x" });

    const postRoute = {
      method: "POST",
      path: "/things/:id",
      propertyKey: "create",
      parameters: [],
      schema: { params: looseParams },
      declaredParameterCount: 0,
    } as unknown as CompiledRoute;
    const postPlan = planRouteInput(postRoute);
    const posted = await normalizeAutoExposeInput({ id: "7", extra: "x" }, postRoute, postPlan);
    expect(posted.params).toEqual({ id: "7" });
    expect(posted.body).toEqual({ extra: "x" });

    const bodyRoute = {
      method: "POST",
      path: "/things/:id",
      propertyKey: "create",
      parameters: [{ index: 0, kind: "body" }],
      schema: { params: looseParams },
      declaredParameterCount: 1,
    } as unknown as CompiledRoute;
    const bodyPlan = planRouteInput(bodyRoute);
    const bodied = await normalizeAutoExposeInput({ id: "7", extra: "x" }, bodyRoute, bodyPlan);
    expect(bodied.body).toEqual({ extra: "x" });

    const queryRoute = {
      method: "GET",
      path: "/things/:id",
      propertyKey: "get",
      parameters: [{ index: 0, kind: "query" }],
      schema: { params: looseParams },
      declaredParameterCount: 1,
    } as unknown as CompiledRoute;
    const queryPlan = planRouteInput(queryRoute);
    const queried = await normalizeAutoExposeInput({ id: "7", extra: "x" }, queryRoute, queryPlan);
    expect(queried.query).toEqual({ extra: "x" });

    // An undefined input normalizes to an empty object; a non-object input
    // is refused. The SDK never sends either shape over HTTP, so these run
    // against the normalizer directly.
    const bareRoute = {
      method: "GET",
      path: "/things",
      propertyKey: "get",
      parameters: [],
      schema: {},
      declaredParameterCount: 0,
    } as unknown as CompiledRoute;
    const barePlan = planRouteInput(bareRoute);
    expect(await normalizeAutoExposeInput(undefined, bareRoute, barePlan)).toEqual({
      params: {},
      query: {},
      body: undefined,
    });
    let failure: unknown;
    try {
      await normalizeAutoExposeInput("nope", getRoute, getPlan);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(HttpError);
  });

  test("invokes a tool through the platform request and a bare call", async () => {
    const application = await createBindingsApp();
    const runtime = readMcpRuntime(application);
    expect(runtime).toBeDefined();
    const hostPlan = runtime?.plan.tools.find((tool) => tool.name === "bindings.readHost");
    const anyPlan = runtime?.plan.tools.find((tool) => tool.name === "bindings.readAny");
    expect(hostPlan).toBeDefined();
    expect(anyPlan).toBeDefined();
    if (hostPlan === undefined || anyPlan === undefined || runtime === undefined) {
      await application.close();
      return;
    }

    // No request reaches the handler, so the call builds a synthetic request.
    const bare: McpContext = { kind: "tool", name: "bindings.readHost", transport: "http" };
    expect(await invokeMcpPrimitive(hostPlan, runtime.container, {}, bare)).toBe("localhost");
    expect(await invokeMcpPrimitive(anyPlan, runtime.container, {}, bare)).toBe("GET");

    // A platform request context carries the request itself.
    const methodPlan = runtime?.plan.tools.find((tool) => tool.name === "bindings.readMethod");
    expect(methodPlan).toBeDefined();
    if (methodPlan !== undefined) {
      const platformCall: McpContext = {
        kind: "tool",
        name: "bindings.readMethod",
        transport: "http",
        request: new Request("http://localhost:3000/mcp", { method: "POST" }),
      };
      expect(await invokeMcpPrimitive(methodPlan, runtime.container, {}, platformCall)).toBe(
        "POST",
      );
    }

    // Headers and cookies validate from that request too.
    const tenantPlan = runtime?.plan.tools.find(
      (tool) => tool.name === "bindings.readTenantStrict",
    );
    expect(tenantPlan).toBeDefined();
    if (tenantPlan !== undefined) {
      const platformCall: McpContext = {
        kind: "tool",
        name: "bindings.readTenantStrict",
        transport: "http",
        request: new Request("http://localhost:3000/mcp", {
          headers: { "x-tenant": "acme" },
        }),
      };
      expect(await invokeMcpPrimitive(tenantPlan, runtime.container, {}, platformCall)).toBe(
        "acme",
      );
    }

    await application.close();
  });
});
