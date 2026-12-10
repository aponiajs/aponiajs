import { describe, expect, test } from "bun:test";
import {
  Controller,
  Get,
  Injectable,
  Ip,
  MessageBody,
  Module,
  ResponseSettings,
  SubscribeMessage,
  WebSocketGateway,
  type AponiaMiddleware,
  type MiddlewareConsumer,
  type ResponseSettingsState,
  type RouteContext,
} from "@aponiajs/common";
import { AponiaFactory, toCloudflareHandler } from "./index.ts";

@Controller("greetings")
class GreetingController {
  @Get()
  index(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get(":name")
  greet(@Ip() ip: string | undefined): { readonly ip: string | null } {
    return { ip: ip ?? null };
  }
}

@Module({ controllers: [GreetingController] })
class GreetingModule {}

@WebSocketGateway({ path: "/ws" })
@Injectable()
class EchoGateway {
  @SubscribeMessage("ping")
  ping(@MessageBody() data: unknown): unknown {
    return data;
  }
}

@Module({ providers: [EchoGateway] })
class GatewayModule {}

const emptyCtx = {};

describe("platform-cloudflare", () => {
  test("boots on Cloudflare and answers a declared route in-process", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/greetings"));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      expect(application.platform).toBe("cloudflare");
    } finally {
      await application.close();
    }
  });

  test("declines a request it has no route for", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      expect(await application.tryHandle(new Request("http://localhost/none"))).toBeUndefined();
    } finally {
      await application.close();
    }
  });

  test("answers @Ip() with undefined on Workers, which state no peer address", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/greetings/ada"));
      expect(await response.json()).toEqual({ ip: null });
    } finally {
      await application.close();
    }
  });

  test("has no listener: listen refuses with UNSUPPORTED_PLATFORM_FEATURE", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const error = await application.listen(0).then(
        () => undefined,
        (caught: unknown) => caught as { readonly code?: unknown },
      );
      expect(error?.code).toBe("UNSUPPORTED_PLATFORM_FEATURE");
    } finally {
      await application.close();
    }
  });

  test("refuses static assets, which the Workers host does not serve", async () => {
    const error = await AponiaFactory.create(GreetingModule, {
      logger: false,
      staticAssets: [{ prefix: "/files", root: "files" }],
    }).then(
      () => undefined,
      (caught: unknown) => caught as { readonly code?: unknown },
    );
    expect(error?.code).toBe("UNSUPPORTED_PLATFORM_FEATURE");
  });

  test("records a gateway at boot and answers its upgrade with 426, not a socket", async () => {
    const application = await AponiaFactory.create(GatewayModule, { logger: false });
    try {
      expect(application.getHttpAdapter().gateways.has("/ws")).toBe(true);
      const response = await application.handle(
        new Request("http://localhost/ws", {
          headers: { upgrade: "websocket", connection: "Upgrade" },
        }),
      );
      expect(response.status).toBe(426);
      const problem = (await response.json()) as { readonly code?: unknown };
      expect(problem.code).toBe("WEBSOCKET_UPGRADE_REQUIRED");
    } finally {
      await application.close();
    }
  });

  test("answers an upgrade for a path no gateway mounts with 404", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const response = await application.handle(
        new Request("http://localhost/ws", {
          headers: { upgrade: "websocket", connection: "Upgrade" },
        }),
      );
      expect(response.status).toBe(404);
    } finally {
      await application.close();
    }
  });

  test("serves a gateway app through the Workers handler", async () => {
    const application = await AponiaFactory.create(GatewayModule, { logger: false });
    try {
      const fetch = toCloudflareHandler(application);
      const missing = await fetch(new Request("http://localhost/none"), {}, emptyCtx);
      expect(missing.status).toBe(404);
    } finally {
      await application.close();
    }
  });
});

@Injectable()
class HeaderMiddleware implements AponiaMiddleware {
  use(context: RouteContext, next: () => Promise<unknown>): unknown {
    context.set.headers["x-middleware"] = "yes";
    return next();
  }
}

@Injectable()
class ArrayHeaderMiddleware implements AponiaMiddleware {
  use(context: RouteContext, next: () => Promise<unknown>): unknown {
    context.set.headers["x-multi"] = ["a", "b"];
    return next();
  }
}

@Injectable()
class PlainShortCircuitMiddleware implements AponiaMiddleware {
  use(_context: RouteContext, _next: () => Promise<unknown>): unknown {
    return new Response("plain-short", { status: 201 });
  }
}

@Injectable()
class ShortCircuitMiddleware implements AponiaMiddleware {
  use(context: RouteContext, _next: () => Promise<unknown>): unknown {
    context.set.headers["x-short"] = "circuit";
    return new Response("short", { status: 202 });
  }
}

@Injectable()
class SilentMiddleware implements AponiaMiddleware {
  use(): unknown {
    return undefined;
  }
}

@Injectable()
class StatusOnlyMiddleware implements AponiaMiddleware {
  use(context: RouteContext, next: () => Promise<unknown>): unknown {
    context.set.status = 201;
    return next();
  }
}

@Controller("mw")
class MwController {
  @Get("header")
  header(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("route-wins")
  routeWins(@ResponseSettings() settings: ResponseSettingsState): { readonly ok: boolean } {
    settings.headers["x-middleware"] = "route";
    return { ok: true };
  }

  @Get("array")
  array(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("short")
  short(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("plain-short")
  plainShort(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("silent")
  silent(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("status")
  status(): { readonly ok: boolean } {
    return { ok: true };
  }
}

@Module({
  controllers: [MwController],
  providers: [
    HeaderMiddleware,
    ArrayHeaderMiddleware,
    ShortCircuitMiddleware,
    PlainShortCircuitMiddleware,
    SilentMiddleware,
    StatusOnlyMiddleware,
  ],
})
class MwModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(HeaderMiddleware).forRoutes("/mw/header", "/mw/route-wins");
    consumer.apply(ArrayHeaderMiddleware).forRoutes("/mw/array");
    consumer.apply(ShortCircuitMiddleware).forRoutes("/mw/short");
    consumer.apply(PlainShortCircuitMiddleware).forRoutes("/mw/plain-short");
    consumer.apply(SilentMiddleware).forRoutes("/mw/silent");
    consumer.apply(StatusOnlyMiddleware).forRoutes("/mw/status");
  }
}

describe("middleware on Cloudflare", () => {
  test("carries middleware headers onto the route answer, and the route wins a clash", async () => {
    const application = await AponiaFactory.create(MwModule, { logger: false });
    try {
      const headed = await application.handle(new Request("http://localhost/mw/header"));
      expect(headed.status).toBe(200);
      expect(headed.headers.get("x-middleware")).toBe("yes");

      const routeWins = await application.handle(new Request("http://localhost/mw/route-wins"));
      expect(routeWins.headers.get("x-middleware")).toBe("route");

      const array = await application.handle(new Request("http://localhost/mw/array"));
      expect(array.headers.get("x-multi")).toBe("a, b");
    } finally {
      await application.close();
    }
  });

  test("applies the short-circuit response with the middleware settings", async () => {
    const application = await AponiaFactory.create(MwModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/mw/short"));
      expect(response.status).toBe(202);
      expect(response.headers.get("x-short")).toBe("circuit");
      expect(await response.text()).toBe("short");

      const plain = await application.handle(new Request("http://localhost/mw/plain-short"));
      expect(plain.status).toBe(201);
      expect(plain.headers.has("x-short")).toBe(false);
      expect(await plain.text()).toBe("plain-short");
    } finally {
      await application.close();
    }
  });

  test("answers 404 when a middleware ends the chain without a response", async () => {
    const application = await AponiaFactory.create(MwModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/mw/silent"));
      expect(response.status).toBe(404);
    } finally {
      await application.close();
    }
  });

  test("never lets a middleware status reach the route answer", async () => {
    const application = await AponiaFactory.create(MwModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/mw/status"));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
    } finally {
      await application.close();
    }
  });
});

describe("routing edge cases on Cloudflare", () => {
  test("answers a trailing-slash path through the route it trims to", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/greetings/ada/"));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ip: null });
    } finally {
      await application.close();
    }
  });

  test("answers a HEAD request through a GET route when no HEAD route is mounted", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const response = await application.handle(
        new Request("http://localhost/greetings/ada", { method: "HEAD" }),
      );
      expect(response.status).toBe(200);
    } finally {
      await application.close();
    }
  });

  test("createNative boots the native application and answers in-process", async () => {
    const native = await AponiaFactory.createNative(GreetingModule, { logger: false });
    expect(native.gateways.size).toBe(0);
    const response = await native.fetch(new Request("http://localhost/greetings"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });
});
