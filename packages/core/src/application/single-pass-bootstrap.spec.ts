import { describe, expect, test } from "bun:test";
import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Param,
  Post,
  UseGuards,
  buildResponse,
  readCookies,
  readHeaders,
  readQuery,
  type CanActivate,
  type MountedRoute,
  type PlatformHost,
  type PlatformRouteContext,
  type PlatformRouteHandler,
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
