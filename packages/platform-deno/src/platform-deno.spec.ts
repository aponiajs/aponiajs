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
import { createBootstrapFactory } from "@aponiajs/core";
import { AponiaFactory, createDenoHost, toDenoServeHandler } from "./index.ts";
import { readDenoRuntime } from "./host/deno-runtime.ts";
import type {
  DenoHttpServer,
  DenoServeFunction,
  DenoServeHandlerInfo,
  DenoUpgradeWebSocketFunction,
} from "./index.ts";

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

/** A `Deno.serve` stand-in that captures the handler instead of binding a port. */
function createFakeServe(): {
  readonly serve: DenoServeFunction;
  handler:
    | ((request: Request, info: DenoServeHandlerInfo) => Response | Promise<Response>)
    | undefined;
  shutdownCalled: boolean;
} {
  const fake = {
    serve: ((options) => {
      fake.handler = options.handler;
      return {
        addr: {
          transport: "tcp" as const,
          hostname: "127.0.0.1",
          port: options.port === 0 ? 8123 : options.port,
        },
        finished: new Promise<void>(() => {}),
        shutdown: async () => {
          fake.shutdownCalled = true;
        },
      } satisfies DenoHttpServer;
    }) as DenoServeFunction,
    handler: undefined as
      | ((request: Request, info: DenoServeHandlerInfo) => Response | Promise<Response>)
      | undefined,
    shutdownCalled: false,
  };
  return fake;
}

function serveInfo(hostname: string): DenoServeHandlerInfo {
  return { remoteAddr: { transport: "tcp", hostname, port: 52341 } };
}

/**
 * The `101 Switching Protocols` response a real upgrade returns.
 *
 * The `Response` constructor only accepts statuses 200–599, so the status
 * is set on the instance instead; the value is what the runtime returns, not
 * what the constructor can express.
 */
function switchingProtocols(): Response {
  const response = new Response(null, { status: 200 });
  return Object.defineProperty(response, "status", { value: 101 });
}

describe("platform-deno", () => {
  test("boots on Deno and answers a declared route in-process", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/greetings"));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      expect(application.platform).toBe("deno");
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

  test("answers @Ip() with undefined in-process", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/greetings/ada"));
      expect(await response.json()).toEqual({ ip: null });
    } finally {
      await application.close();
    }
  });

  test("refuses to listen without the Deno runtime", async () => {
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

  test("refuses a gateway graph without the Deno runtime", async () => {
    const error = await AponiaFactory.create(GatewayModule, { logger: false }).then(
      () => undefined,
      (caught: unknown) => caught as { readonly code?: unknown },
    );
    expect(error?.code).toBe("UNSUPPORTED_PLATFORM_FEATURE");
  });

  test("refuses static assets, which the Deno host does not serve", async () => {
    const error = await AponiaFactory.create(GreetingModule, {
      logger: false,
      staticAssets: [{ prefix: "/files", root: "files" }],
    }).then(
      () => undefined,
      (caught: unknown) => caught as { readonly code?: unknown },
    );
    expect(error?.code).toBe("UNSUPPORTED_PLATFORM_FEATURE");
  });

  test("listens through an injected serve and answers over its handler", async () => {
    const fake = createFakeServe();
    const factory = createBootstrapFactory(createDenoHost({ serve: fake.serve }));
    const application = await factory.create(GreetingModule, { logger: false });
    try {
      await application.listen(0);
      expect(application.getUrl()).toBe("http://localhost:8123");
      expect(application.getHttpServer()).not.toBeUndefined();
      const response = await fake.handler!(
        new Request("http://localhost/greetings/ada"),
        serveInfo("203.0.113.9"),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ip: "203.0.113.9" });
    } finally {
      await application.close();
      expect(fake.shutdownCalled).toBe(true);
    }
  });

  test("answers a parameterized route over the injected listener, not the fast table", async () => {
    const fake = createFakeServe();
    const factory = createBootstrapFactory(createDenoHost({ serve: fake.serve }));
    const application = await factory.create(GreetingModule, { logger: false });
    try {
      await application.listen(0);
      const response = await fake.handler!(
        new Request("http://localhost/greetings/ada"),
        serveInfo("127.0.0.1"),
      );
      expect(response.status).toBe(200);
    } finally {
      await application.close();
    }
  });

  test("upgrades a WebSocket through an injected serve and upgrade", async () => {
    const fake = createFakeServe();
    const sockets: FakeSocket[] = [];
    const upgrade: DenoUpgradeWebSocketFunction = () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return { socket: socket as unknown as WebSocket, response: switchingProtocols() };
    };
    const factory = createBootstrapFactory(
      createDenoHost({ serve: fake.serve, upgradeWebSocket: upgrade }),
    );
    const application = await factory.create(GatewayModule, { logger: false });
    try {
      await application.listen(0);
      const response = await fake.handler!(
        new Request("http://localhost/ws", {
          headers: { upgrade: "websocket", connection: "Upgrade" },
        }),
        serveInfo("127.0.0.1"),
      );
      expect(response.status).toBe(101);
      const socket = sockets[0]!;
      socket.deliver(JSON.stringify({ event: "ping", data: "hello" }));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(socket.sent).toEqual([JSON.stringify({ event: "ping", data: "hello" })]);
    } finally {
      await application.close();
    }
  });

  test("answers an upgrade for an unknown gateway path with 404", async () => {
    const fake = createFakeServe();
    const upgrade: DenoUpgradeWebSocketFunction = () => {
      throw new Error("must not upgrade");
    };
    const factory = createBootstrapFactory(
      createDenoHost({ serve: fake.serve, upgradeWebSocket: upgrade }),
    );
    const application = await factory.create(GreetingModule, { logger: false });
    try {
      await application.listen(0);
      const response = await fake.handler!(
        new Request("http://localhost/ws", {
          headers: { upgrade: "websocket", connection: "Upgrade" },
        }),
        serveInfo("127.0.0.1"),
      );
      expect(response.status).toBe(404);
    } finally {
      await application.close();
    }
  });
});

describe("toDenoServeHandler", () => {
  test("answers the routes the application owns and 404s the rest, threading the peer address", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const handler = toDenoServeHandler(application);
      const response = await handler(
        new Request("http://localhost/greetings/ada"),
        serveInfo("203.0.113.5"),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ip: "203.0.113.5" });
      const missing = await handler(new Request("http://localhost/none"), serveInfo("127.0.0.1"));
      expect(missing.status).toBe(404);
    } finally {
      await application.close();
    }
  });
});

/** A `WebSocket` stand-in the injected upgrade returns. */
class FakeSocket extends EventTarget {
  readonly sent: string[] = [];

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.dispatchEvent(new Event("close"));
  }

  deliver(data: string): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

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
    // A short-circuit without any mutated settings: the answer passes
    // through untouched.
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
    // Neither a response nor `next()`: the chain ends with nothing routed.
    return undefined;
  }
}

@Injectable()
class StatusOnlyMiddleware implements AponiaMiddleware {
  use(context: RouteContext, next: () => Promise<unknown>): unknown {
    // A status with no headers: the settings mutated, but there is no header
    // to carry onto the route's answer.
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

describe("middleware on Deno", () => {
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

describe("routing edge cases on Deno", () => {
  test("answers a trailing-slash path through the route it trims to", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      // The parameter route is not static-eligible, so the request reaches
      // the router, which tries the path with its trailing slash trimmed.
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

describe("the Deno listener branches", () => {
  test("routes through the request pipeline when policies install one", async () => {
    const fake = createFakeServe();
    const factory = createBootstrapFactory(createDenoHost({ serve: fake.serve }));
    const application = await factory.create(GreetingModule, {
      logger: false,
      cors: { origin: "https://app.test" },
    });
    try {
      await application.listen(0);
      const response = await fake.handler!(
        new Request("http://localhost/greetings", {
          headers: { origin: "https://app.test" },
        }),
        serveInfo("127.0.0.1"),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBe("https://app.test");
    } finally {
      await application.close();
    }
  });

  test("answers a static GET route from the compiled fast table", async () => {
    const fake = createFakeServe();
    const factory = createBootstrapFactory(createDenoHost({ serve: fake.serve }));
    const application = await factory.create(GreetingModule, { logger: false });
    try {
      await application.listen(0);
      const response = await fake.handler!(
        new Request("http://localhost/greetings"),
        serveInfo("127.0.0.1"),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      const slashed = await fake.handler!(
        new Request("http://localhost/greetings/"),
        serveInfo("127.0.0.1"),
      );
      expect(slashed.status).toBe(200);
      expect(await slashed.json()).toEqual({ ok: true });
    } finally {
      await application.close();
    }
  });

  test("answers 500 Problem Details when the upgrade throws", async () => {
    const fake = createFakeServe();
    const throwing: DenoUpgradeWebSocketFunction = () => {
      throw new Error("boom");
    };
    const factory = createBootstrapFactory(
      createDenoHost({ serve: fake.serve, upgradeWebSocket: throwing }),
    );
    const application = await factory.create(GatewayModule, { logger: false });
    try {
      await application.listen(0);
      const response = await fake.handler!(
        new Request("http://localhost/ws", {
          headers: { upgrade: "websocket", connection: "Upgrade" },
        }),
        serveInfo("127.0.0.1"),
      );
      expect(response.status).toBe(500);
      const problem = (await response.json()) as { readonly code?: unknown };
      expect(problem.code).toBe("INTERNAL_SERVER_ERROR");
    } finally {
      await application.close();
    }
  });
});

describe("readDenoRuntime", () => {
  test("answers undefined where the Deno global does not exist", () => {
    expect(readDenoRuntime()).toBeUndefined();
  });

  test("answers undefined when the Deno global has no serve function", () => {
    const holder = globalThis as { Deno?: unknown };
    const previous = holder.Deno;
    holder.Deno = { serve: "not a function", upgradeWebSocket: () => ({}) };
    try {
      expect(readDenoRuntime()).toBeUndefined();
    } finally {
      if (previous === undefined) {
        delete holder.Deno;
      } else {
        holder.Deno = previous;
      }
    }
  });

  test("answers the runtime when serve and upgradeWebSocket are functions", () => {
    const holder = globalThis as { Deno?: unknown };
    const previous = holder.Deno;
    const runtime = {
      serve: () => ({}) as never,
      upgradeWebSocket: () => ({}) as never,
    };
    holder.Deno = runtime;
    try {
      expect(readDenoRuntime()).toBe(runtime as never);
    } finally {
      if (previous === undefined) {
        delete holder.Deno;
      } else {
        holder.Deno = previous;
      }
    }
  });
});
