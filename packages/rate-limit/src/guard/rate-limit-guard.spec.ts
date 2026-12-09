import { afterEach, describe, expect, test } from "bun:test";
import {
  AponiaError,
  Controller,
  Get,
  HttpError,
  Injectable,
  Module,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
  type RouteContext,
} from "@aponiajs/common";
import { AponiaFactory, type AponiaApplication } from "@aponiajs/platform-elysia";
import { RateLimit, RateLimitGuard, RateLimitModule, RateLimitService } from "../index.ts";

let application: AponiaApplication | undefined;

afterEach(async () => {
  await application?.close();
  application = undefined;
});

describe("RateLimitGuard", () => {
  test("allows the configured limit, exposes headers, and refuses the next request", async () => {
    @Controller("limited")
    @UseGuards(RateLimitGuard)
    class LimitedController {
      @Get()
      @RateLimit({ limit: 2, windowMs: 60_000 })
      read(): string {
        return "ok";
      }
    }

    @Module({
      imports: [RateLimitModule.register()],
      controllers: [LimitedController],
    })
    class AppModule {}

    application = await AponiaFactory.create(AppModule, { logger: false });

    const first = await application.handle(new Request("http://localhost/limited"));
    const second = await application.handle(new Request("http://localhost/limited"));
    const third = await application.handle(new Request("http://localhost/limited"));

    expect(first.status).toBe(200);
    expect(first.headers.get("ratelimit-limit")).toBe("2");
    expect(first.headers.get("ratelimit-remaining")).toBe("1");
    expect(second.status).toBe(200);
    expect(second.headers.get("ratelimit-remaining")).toBe("0");
    expect(third.status).toBe(429);
    expect(third.headers.get("content-type")).toContain("application/problem+json");
    expect(third.headers.get("retry-after")).toMatch(/^[1-9]\d*$/);
    expect(first.headers.get("retry-after")).toBeNull();
  });

  test("uses a registration default when the route declares no override", async () => {
    @Controller("default")
    @UseGuards(RateLimitGuard)
    class DefaultController {
      @Get()
      read(): string {
        return "ok";
      }
    }

    @Module({
      imports: [RateLimitModule.register({ limit: 1, windowMs: 60_000 })],
      controllers: [DefaultController],
    })
    class AppModule {}

    application = await AponiaFactory.create(AppModule, { logger: false });

    const first = await application.handle(new Request("http://localhost/default"));
    const second = await application.handle(new Request("http://localhost/default"));

    expect(first.status).toBe(200);
    expect(first.headers.get("ratelimit-limit")).toBe("1");
    expect(second.status).toBe(429);
  });

  test("isolates two routes by the default route-identity key", async () => {
    @Controller("routes")
    @UseGuards(RateLimitGuard)
    class RoutesController {
      @Get("first")
      first(): string {
        return "first";
      }

      @Get("second")
      second(): string {
        return "second";
      }
    }

    @Module({
      imports: [RateLimitModule.register({ limit: 1, windowMs: 60_000 })],
      controllers: [RoutesController],
    })
    class AppModule {}

    application = await AponiaFactory.create(AppModule, { logger: false });

    expect((await application.handle(new Request("http://localhost/routes/first"))).status).toBe(
      200,
    );
    expect((await application.handle(new Request("http://localhost/routes/second"))).status).toBe(
      200,
    );
    expect((await application.handle(new Request("http://localhost/routes/first"))).status).toBe(
      429,
    );
  });

  test("isolates two authenticated users by the default key", async () => {
    @Injectable()
    class HeaderUserGuard implements CanActivate {
      canActivate(context: ExecutionContext): boolean {
        const request = context.switchToHttp().getRequest();
        const subject = request.headers["x-user"];
        if (typeof subject === "string" && subject.length > 0) {
          (request as unknown as { user?: unknown }).user = { sub: subject };
        }
        return true;
      }
    }

    @Controller("users")
    @UseGuards(HeaderUserGuard, RateLimitGuard)
    class UsersController {
      @Get()
      @RateLimit({ limit: 1, windowMs: 60_000 })
      read(): string {
        return "ok";
      }
    }

    @Module({
      imports: [RateLimitModule.register()],
      controllers: [UsersController],
      providers: [HeaderUserGuard],
    })
    class AppModule {}

    application = await AponiaFactory.create(AppModule, { logger: false });

    const asUser = (user: string): Request =>
      new Request("http://localhost/users", { headers: { "x-user": user } });

    expect((await application.handle(asUser("ada"))).status).toBe(200);
    expect((await application.handle(asUser("ada"))).status).toBe(429);
    expect((await application.handle(asUser("grace"))).status).toBe(200);
    expect((await application.handle(asUser("grace"))).status).toBe(429);
  });

  test("isolates two peer addresses by the default key", async () => {
    @Controller("peers")
    @UseGuards(RateLimitGuard)
    class PeersController {
      @Get()
      @RateLimit({ limit: 1, windowMs: 60_000 })
      read(): string {
        return "ok";
      }
    }

    @Module({
      imports: [RateLimitModule.register()],
      controllers: [PeersController],
    })
    class AppModule {}

    application = await AponiaFactory.create(AppModule, { logger: false });
    const guard = application.get(RateLimitGuard);
    const instance = new PeersController();
    const contextFor = (ip: string): ExecutionContext => {
      const request = {
        request: new Request("http://localhost/peers"),
        path: "/peers",
        set: { headers: {}, status: 200 },
        body: undefined,
        query: {},
        params: {},
        headers: {},
        cookie: {},
        ip,
      } as unknown as RouteContext;
      return {
        getClass: () => PeersController,
        getHandler: () => instance.read,
        getRoute: () => ({ method: "GET", path: "/peers" }),
        getType: () => "http",
        getContext: () => request,
        switchToHttp: () => ({ getRequest: () => request }),
        switchToRpc: () => {
          throw new Error("unused");
        },
        switchToWs: () => {
          throw new Error("unused");
        },
      } as unknown as ExecutionContext;
    };
    const statusOf = async (ip: string): Promise<number> => {
      try {
        await guard.canActivate(contextFor(ip));
        return 200;
      } catch (error) {
        return error instanceof HttpError ? error.status : 500;
      }
    };

    expect(await statusOf("10.0.0.1")).toBe(200);
    expect(await statusOf("10.0.0.1")).toBe(429);
    expect(await statusOf("10.0.0.2")).toBe(200);
    expect(await statusOf("10.0.0.2")).toBe(429);
  });

  test("does not split buckets by a forged X-Forwarded-For header", async () => {
    @Controller("forwarded")
    @UseGuards(RateLimitGuard)
    class ForwardedController {
      @Get()
      @RateLimit({ limit: 1, windowMs: 60_000 })
      read(): string {
        return "ok";
      }
    }

    @Module({
      imports: [RateLimitModule.register()],
      controllers: [ForwardedController],
    })
    class AppModule {}

    application = await AponiaFactory.create(AppModule, { logger: false });

    const first = await application.handle(
      new Request("http://localhost/forwarded", {
        headers: { "x-forwarded-for": "10.0.0.1" },
      }),
    );
    const second = await application.handle(
      new Request("http://localhost/forwarded", {
        headers: { "x-forwarded-for": "10.0.0.2" },
      }),
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
  });

  test("accepts a route-specific key function", async () => {
    @Controller("keyed")
    @UseGuards(RateLimitGuard)
    class KeyedController {
      @Get()
      @RateLimit({
        limit: 1,
        key: (context) => context.switchToHttp().getRequest().headers["x-bucket"] ?? "none",
      })
      read(): string {
        return "ok";
      }
    }

    @Module({
      imports: [RateLimitModule.register()],
      controllers: [KeyedController],
    })
    class AppModule {}

    application = await AponiaFactory.create(AppModule, { logger: false });

    const first = await application.handle(
      new Request("http://localhost/keyed", { headers: { "x-bucket": "first" } }),
    );
    const second = await application.handle(
      new Request("http://localhost/keyed", { headers: { "x-bucket": "second" } }),
    );
    const third = await application.handle(
      new Request("http://localhost/keyed", { headers: { "x-bucket": "first" } }),
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);
  });

  test("reports every invalid registration option in one boot-time refusal", () => {
    const error = captureAponiaError(() =>
      RateLimitModule.register({ limit: 0, windowMs: 0, maxKeys: 0 }),
    );

    expect(error.code).toBe("INVALID_RATE_LIMIT");
    expect(error.details).toEqual({
      issues: [
        "limit must be a positive integer",
        "windowMs must be a positive integer",
        "maxKeys must be a positive integer",
      ],
    });
  });

  test("exposes the service decision for a custom guard", async () => {
    @Module({ imports: [RateLimitModule.register({ limit: 1, windowMs: 60_000 })] })
    class AppModule {}

    application = await AponiaFactory.create(AppModule, { logger: false });
    const service = application.get(RateLimitService);

    expect(service.limit).toBe(1);
    expect(service.windowMs).toBe(60_000);

    const first = await service.check("custom");
    const second = await service.check("custom");

    expect(first.allowed).toBe(true);
    expect(first.remaining).toBe(0);
    expect(second.allowed).toBe(false);
    expect(second.remaining).toBe(0);

    expect(await captureAponiaErrorAsync(() => service.check("custom", { limit: 0 }))).toEqual(
      expect.objectContaining({ code: "INVALID_RATE_LIMIT" }),
    );
    expect(await captureAponiaErrorAsync(() => service.check("custom", { windowMs: 0 }))).toEqual(
      expect.objectContaining({ code: "INVALID_RATE_LIMIT" }),
    );
  });

  test("uses a module-level key function when the route declares none", async () => {
    @Controller("module-keyed")
    @UseGuards(RateLimitGuard)
    class ModuleKeyedController {
      @Get()
      read(): string {
        return "ok";
      }
    }

    @Module({
      imports: [
        RateLimitModule.register({
          limit: 1,
          windowMs: 60_000,
          key: (context) => context.switchToHttp().getRequest().headers["x-bucket"] ?? "none",
        }),
      ],
      controllers: [ModuleKeyedController],
    })
    class AppModule {}

    const app = await AponiaFactory.create(AppModule, { logger: false });
    application = app;
    const request = async (bucket: string): Promise<Response> =>
      app.handle(new Request("http://localhost/module-keyed", { headers: { "x-bucket": bucket } }));

    expect((await request("first")).status).toBe(200);
    expect((await request("first")).status).toBe(429);
    expect((await request("second")).status).toBe(200);
  });
});

function captureAponiaError(run: () => unknown): AponiaError {
  try {
    run();
  } catch (error) {
    if (error instanceof AponiaError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected an AponiaError.");
}

async function captureAponiaErrorAsync(run: () => Promise<unknown>): Promise<AponiaError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof AponiaError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected an AponiaError.");
}
