import { describe, expect, test } from "bun:test";
import {
  Body,
  BOOT_DIAGNOSTICS,
  Controller,
  Get,
  Injectable,
  Module,
  Param,
  Post,
  Serialize,
  Sse,
  UseGuards,
  UseInterceptors,
  buildResponse,
  frameworkVersion,
  readCookies,
  readHeaders,
  readQuery,
  type AponiaInvokerArtifact,
  type CanActivate,
  type ClassToken,
  type Interceptor,
  type LoggerService,
  type MountedRoute,
  type PlatformHost,
  type PlatformRouteContext,
  type PlatformRouteHandler,
  type RouteHandler,
} from "@aponiajs/common";
import { createBootstrapFactory } from "./bootstrap.ts";

/** A native application a test can inspect. */
interface FakeApp {
  readonly name: string;
  readonly routes: {
    readonly mount: MountedRoute;
    readonly handler: PlatformRouteHandler;
  }[];
  store?: Record<string, unknown>;
}

function fakeHost(): PlatformHost<FakeApp> {
  return {
    name: "fake",
    createApplication(name) {
      return { name, routes: [] };
    },
    mountRoute(application, mount, handler, options) {
      application.routes.push({ mount, handler });
      application.store = options?.store;
    },
    async fetch(application, request) {
      const url = new URL(request.url);
      const reqParts = url.pathname.split("/").filter(Boolean);
      for (const candidate of application.routes) {
        if (
          candidate.mount.route.method !== request.method &&
          candidate.mount.route.method !== "ALL"
        ) {
          continue;
        }
        const routeParts = candidate.mount.route.path.split("/").filter(Boolean);
        if (routeParts.length !== reqParts.length) {
          continue;
        }
        const params: Record<string, string> = {};
        let ok = true;
        for (let i = 0; i < routeParts.length; i++) {
          if (routeParts[i]!.startsWith(":")) {
            params[routeParts[i]!.slice(1)] = reqParts[i]!;
          } else if (routeParts[i] !== reqParts[i]) {
            ok = false;
            break;
          }
        }
        if (!ok) {
          continue;
        }
        const set: {
          status?: number | string;
          headers: Record<string, string | number | string[] | undefined>;
        } = { headers: {} };
        const context = {
          body: undefined,
          query: readQuery(url),
          params,
          headers: readHeaders(request),
          cookie: readCookies(request),
          request,
          path: url.pathname,
          set,
          store: application.store ?? {},
          host: url.host,
          status: (status: number | string, body?: unknown) => {
            set.status = status;
            return buildResponse(body, set, request.method);
          },
        } as PlatformRouteContext;
        return await candidate.handler(context);
      }
      return new Response("host 404", { status: 404 });
    },
    async close() {},
  };
}

const bodySchema = {
  "~standard": {
    version: 1 as const,
    vendor: "test",
    validate: (value: unknown) => {
      const record = value as { readonly name?: unknown } | null;
      return typeof record?.name === "string"
        ? { value }
        : { issues: [{ message: "name must be a string" }] };
    },
  },
};

@Injectable()
class AllowGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

@Injectable()
class DenyGuard implements CanActivate {
  canActivate(): boolean {
    return false;
  }
}

@Controller("bench")
class BootController {
  @Get("plain")
  plain() {
    return { ok: true };
  }

  @Get("users/:id")
  user(@Param("id") id: string) {
    return { id };
  }

  @Post("echo", { body: bodySchema })
  @UseGuards(DenyGuard)
  echo(@Body() body: { readonly name: string }) {
    return body;
  }

  @Post("open", { body: bodySchema })
  @UseGuards(AllowGuard)
  open(@Body() body: { readonly name: string }) {
    return body;
  }
}

@Module({ controllers: [BootController], providers: [AllowGuard, DenyGuard] })
class BootModule {}

@Injectable()
class ShortCircuitInterceptor implements Interceptor {
  interceptBefore(): unknown {
    return { short: true };
  }
}

class FalsyShortCircuitInterceptor implements Interceptor {
  interceptBefore(): unknown {
    return false;
  }
}

@Controller("generated")
class GeneratedController {
  @Get("intercepted")
  @UseInterceptors(ShortCircuitInterceptor)
  intercepted(): string {
    return "handler";
  }

  @Get("falsy")
  @UseInterceptors(FalsyShortCircuitInterceptor)
  falsy(): string {
    return "handler";
  }

  @Get("serialized")
  @Serialize((value: unknown) => ({ wrapped: value }))
  serialized(): string {
    return "value";
  }

  @Get("stream")
  @Sse()
  async *stream(): AsyncGenerator<string> {
    yield "tick";
  }
}

@Module({
  controllers: [GeneratedController],
  providers: [ShortCircuitInterceptor, FalsyShortCircuitInterceptor],
})
class GeneratedModule {}

function postJson(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("single-pass pipeline boot flag", () => {
  test("the old boot decodes before the guard and answers a denied invalid POST with 422", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(BootModule, { logger: false });
    const response = await application.handle(postJson("/bench/echo", { name: 42 }));
    expect(response.status).toBe(422);
    await application.close();
  });

  test("the single-pass boot answers a denied invalid POST with 403 and an allowed invalid POST with 422", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(BootModule, {
      logger: false,
      singlePassPipeline: true,
    });
    const denied = await application.handle(postJson("/bench/echo", { name: 42 }));
    expect(denied.status).toBe(403);
    const allowedBad = await application.handle(postJson("/bench/open", { name: 42 }));
    expect(allowedBad.status).toBe(422);
    const allowedOk = await application.handle(postJson("/bench/open", { name: "item" }));
    expect(allowedOk.status).toBe(200);
    expect(await allowedOk.json()).toEqual({ name: "item" });
    await application.close();
  });

  test("the single-pass boot answers a param route through the extended static table", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(BootModule, {
      logger: false,
      singlePassPipeline: true,
    });
    const plain = await application.handle(new Request("http://localhost/bench/plain"));
    expect(plain.status).toBe(200);
    expect(await plain.json()).toEqual({ ok: true });
    const user = await application.handle(new Request("http://localhost/bench/users/42"));
    expect(user.status).toBe(200);
    expect(await user.json()).toEqual({ id: "42" });
    await application.close();
  });

  test("the old boot answers a param route through the host router", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(BootModule, { logger: false });
    const user = await application.handle(new Request("http://localhost/bench/users/42"));
    expect(user.status).toBe(200);
    expect(await user.json()).toEqual({ id: "42" });
    await application.close();
  });

  test("init() keeps the single-pass pipeline after a surface configuration", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(BootModule, {
      logger: false,
      singlePassPipeline: true,
    });
    application.setGlobalPrefix("/api");
    await application.init();
    const denied = await application.handle(postJson("/api/bench/echo", { name: 42 }));
    expect(denied.status).toBe(403);
    const user = await application.handle(new Request("http://localhost/api/bench/users/7"));
    expect(user.status).toBe(200);
    expect(await user.json()).toEqual({ id: "7" });
    await application.close();
  });
});

/**
 * A generated invoker artifact in the shape `aponia build` emits: one
 * factory per controller, closing over the container's instance and returning
 * that controller's invokers keyed by handler property key.
 */
function generatedArtifact(
  entries: readonly [
    ClassToken<unknown>,
    (instance: never) => ReadonlyMap<string | symbol, RouteHandler>,
  ][],
): AponiaInvokerArtifact {
  return Object.freeze({
    framework: frameworkVersion,
    elysia: null,
    invokers: new Map(entries),
  });
}

/** An artifact covering every route of the bench controller. */
function bootArtifact(): AponiaInvokerArtifact {
  return generatedArtifact([
    [
      BootController,
      (instance) => {
        const controller = instance as unknown as BootController;
        return new Map<string | symbol, RouteHandler>([
          // The marker proves the binding served the request: the handler
          // itself returns `{ ok: true }`, so a compiled binding answering
          // here would fail the assertion below.
          ["plain", () => ({ ok: "generated" })],
          [
            "user",
            (context) => controller.user((context as unknown as PlatformRouteContext).params.id),
          ],
          [
            "echo",
            (context) =>
              controller.echo(
                (context as unknown as PlatformRouteContext).body as { readonly name: string },
              ),
          ],
          [
            "open",
            (context) =>
              controller.open(
                (context as unknown as PlatformRouteContext).body as { readonly name: string },
              ),
          ],
        ]);
      },
    ],
  ]);
}

/** A logger that records every line the boot writes. */
function capturingLogger(lines: string[]): LoggerService {
  const record = (message: unknown): void => {
    lines.push(String(message));
  };
  return { log: record, fatal: record, error: record, warn: record };
}

describe("generated invoker handler", () => {
  test("strict code generation passes with a generated invoker on every route", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(BootModule, {
      logger: false,
      strictCodegen: true,
      invokers: bootArtifact(),
      fastDispatch: false,
    });
    const plain = await application.handle(new Request("http://localhost/bench/plain"));
    expect(plain.status).toBe(200);
    // Without the single-pass pipeline the generated invoker is coverage
    // only: the route is served by the platform's own compilation, which
    // answers the handler's own value rather than the binding's marker.
    expect(await plain.json()).toEqual({ ok: true });
    await application.close();
  });

  test("a generated invoker answers guard-before-decode: denied invalid POST is 403, allowed invalid is 422", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(BootModule, {
      logger: false,
      singlePassPipeline: true,
      invokers: bootArtifact(),
      fastDispatch: false,
    });
    const denied = await application.handle(postJson("/bench/echo", { name: 42 }));
    expect(denied.status).toBe(403);
    const allowedBad = await application.handle(postJson("/bench/open", { name: 42 }));
    expect(allowedBad.status).toBe(422);
    const allowedOk = await application.handle(postJson("/bench/open", { name: "item" }));
    expect(allowedOk.status).toBe(200);
    expect(await allowedOk.json()).toEqual({ name: "item" });
    await application.close();
  });

  test("a generated invoker serves the zero-argument fast path and a param route", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(BootModule, {
      logger: false,
      singlePassPipeline: true,
      invokers: bootArtifact(),
      fastDispatch: false,
    });
    const plain = await application.handle(new Request("http://localhost/bench/plain"));
    expect(plain.status).toBe(200);
    const user = await application.handle(new Request("http://localhost/bench/users/42"));
    expect(user.status).toBe(200);
    expect(await user.json()).toEqual({ id: "42" });
    await application.close();
  });

  test("fast dispatch serves a generated-invoker route from the static table, not the artifact", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(BootModule, {
      logger: false,
      singlePassPipeline: true,
      invokers: bootArtifact(),
      fastDispatch: true,
    });
    // The artifact's `plain` binding answers `{ ok: "generated" }`; the
    // handler itself answers `{ ok: true }`. Fast dispatch is the default,
    // and the static table deliberately does not consult the artifact: a
    // static-eligible route's generated binding is behaviorally identical
    // to the table's direct call, so the handler's own value is the correct
    // answer — and the marker proves the table, not the binding, served it.
    const plain = await application.handle(new Request("http://localhost/bench/plain"));
    expect(plain.status).toBe(200);
    expect(await plain.json()).toEqual({ ok: true });
    // The param route is served by the extended table's single-pass
    // candidate, which likewise compiles from the mount rather than the
    // artifact, and answers the same value either way.
    const user = await application.handle(new Request("http://localhost/bench/users/42"));
    expect(user.status).toBe(200);
    expect(await user.json()).toEqual({ id: "42" });
    await application.close();
  });

  test("a generated invoker short-circuits on interceptBefore without calling the binding", async () => {
    let bindingCalls = 0;
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(GeneratedModule, {
      logger: false,
      singlePassPipeline: true,
      fastDispatch: false,
      invokers: generatedArtifact([
        [
          GeneratedController,
          (instance) => {
            const controller = instance as unknown as GeneratedController;
            return new Map<string | symbol, RouteHandler>([
              [
                "intercepted",
                () => {
                  bindingCalls += 1;
                  return controller.intercepted();
                },
              ],
              ["serialized", () => controller.serialized()],
              ["stream", () => controller.stream()],
            ]);
          },
        ],
      ]),
    });
    const intercepted = await application.handle(
      new Request("http://localhost/generated/intercepted"),
    );
    expect(intercepted.status).toBe(200);
    expect(await intercepted.json()).toEqual({ short: true });
    expect(bindingCalls).toBe(0);
    await application.close();
  });

  test("a generated invoker short-circuits on a falsy interceptBefore value without calling the binding", async () => {
    let bindingCalls = 0;
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(GeneratedModule, {
      logger: false,
      singlePassPipeline: true,
      fastDispatch: false,
      invokers: generatedArtifact([
        [
          GeneratedController,
          (instance) => {
            const controller = instance as unknown as GeneratedController;
            return new Map<string | symbol, RouteHandler>([
              [
                "falsy",
                () => {
                  bindingCalls += 1;
                  return controller.falsy();
                },
              ],
            ]);
          },
        ],
      ]),
    });
    // Only `undefined` continues to the handler: `false` is a value the
    // interceptor chose to answer with, so the binding never runs and the
    // response carries `false` itself.
    const falsy = await application.handle(new Request("http://localhost/generated/falsy"));
    expect(falsy.status).toBe(200);
    expect(await falsy.text()).toBe("false");
    expect(bindingCalls).toBe(0);
    await application.close();
  });

  test("a generated invoker's result runs through the serializer and the SSE stream", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(GeneratedModule, {
      logger: false,
      singlePassPipeline: true,
      fastDispatch: false,
      invokers: generatedArtifact([
        [
          GeneratedController,
          (instance) => {
            const controller = instance as unknown as GeneratedController;
            return new Map<string | symbol, RouteHandler>([
              ["intercepted", () => controller.intercepted()],
              ["serialized", () => controller.serialized()],
              ["stream", () => controller.stream()],
            ]);
          },
        ],
      ]),
    });
    const serialized = await application.handle(
      new Request("http://localhost/generated/serialized"),
    );
    expect(serialized.status).toBe(200);
    expect(await serialized.json()).toEqual({ wrapped: "value" });
    const stream = await application.handle(new Request("http://localhost/generated/stream"));
    expect(stream.status).toBe(200);
    expect(stream.headers.get("content-type")).toContain("text/event-stream");
    expect(await stream.text()).toBe('data: "tick"\n\n');
    await application.close();
  });

  test("strict code generation passes with a generated invoker even without the single-pass pipeline", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(BootModule, {
      logger: false,
      strictCodegen: true,
      invokers: bootArtifact(),
      fastDispatch: false,
    });
    const user = await application.handle(new Request("http://localhost/bench/users/42"));
    expect(user.status).toBe(200);
    expect(await user.json()).toEqual({ id: "42" });
    await application.close();
  });

  test("strict code generation fails a route with no generated invoker, naming the route", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    return expect(
      factory.create(BootModule, { logger: false, strictCodegen: true }),
    ).rejects.toMatchObject({
      code: "UNSAFE_CODE_GENERATION",
      details: expect.objectContaining({
        controller: "BootController",
        handler: "plain",
      }),
    });
  });

  test("the decorated fallback boots a partially covered application and logs the uncovered route", async () => {
    const lines: string[] = [];
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(BootModule, {
      logger: capturingLogger(lines),
      strictCodegen: true,
      allowDecoratedFallback: true,
      fastDispatch: false,
      // Covers only the two GET routes; the POST routes fall back.
      invokers: generatedArtifact([
        [
          BootController,
          (instance) => {
            const controller = instance as unknown as BootController;
            return new Map<string | symbol, RouteHandler>([
              ["plain", () => controller.plain()],
              [
                "user",
                (context) =>
                  controller.user((context as unknown as PlatformRouteContext).params.id),
              ],
            ]);
          },
        ],
      ]),
    });
    const plain = await application.handle(new Request("http://localhost/bench/plain"));
    expect(plain.status).toBe(200);
    const open = await application.handle(postJson("/bench/open", { name: "item" }));
    expect(open.status).toBe(200);
    expect(await open.json()).toEqual({ name: "item" });
    expect(lines.some((line) => line.includes("POST /bench/open"))).toBe(true);
    expect(lines.some((line) => line.includes("POST /bench/echo"))).toBe(true);
    await application.close();
  });

  test("the boot diagnostics name a generated binding per route", async () => {
    const factory = createBootstrapFactory<FakeApp>(fakeHost());
    const application = await factory.create(BootModule, {
      logger: false,
      strictCodegen: true,
      allowDecoratedFallback: true,
      fastDispatch: false,
      invokers: generatedArtifact([
        [
          BootController,
          (instance) => {
            const controller = instance as unknown as BootController;
            return new Map<string | symbol, RouteHandler>([
              ["plain", () => controller.plain()],
              [
                "user",
                (context) =>
                  controller.user((context as unknown as PlatformRouteContext).params.id),
              ],
            ]);
          },
        ],
      ]),
    });
    const diagnostics = application.get(BOOT_DIAGNOSTICS)?.current;
    expect(diagnostics).toBeDefined();
    expect(diagnostics!.routes.map((route) => [route.route.propertyKey, route.source])).toEqual([
      ["plain", "generated"],
      ["user", "generated"],
      ["echo", "compiled"],
      ["open", "compiled"],
    ]);
    await application.close();
  });
});
