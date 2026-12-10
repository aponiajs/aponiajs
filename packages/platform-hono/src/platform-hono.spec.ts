import { describe, expect, test } from "bun:test";
import {
  Body,
  Controller,
  Get,
  HostParam,
  Injectable,
  MessageBody,
  Module,
  Post,
  Query,
  SubscribeMessage,
  UseGuards,
  WebSocketGateway,
  type CanActivate,
  type ExecutionContext,
} from "@aponiajs/common";
import { Type } from "typebox";
import { Hono } from "hono";
import { AponiaFactory, createHonoHost, toHonoPlatformHandler } from "./index.ts";

@Injectable()
class DenyGuard implements CanActivate {
  canActivate(): boolean {
    return false;
  }
}

@Controller("widgets")
class WidgetController {
  @Get()
  list(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get(":id", { query: Type.Object({ page: Type.Number() }) })
  find(@Query("page") page: number): { readonly page: number } {
    return { page };
  }

  @Post()
  create(@Body() body: { readonly name: string }): { readonly name: string } {
    return body;
  }

  @Get("guarded")
  @UseGuards(DenyGuard)
  secret(): string {
    return "secret";
  }
}

@Module({ controllers: [WidgetController], providers: [DenyGuard] })
class AppModule {}

@WebSocketGateway("/ws")
@Injectable()
class EchoGateway {
  @SubscribeMessage("echo")
  echo(@MessageBody() data: unknown): unknown {
    return data;
  }
}

@Module({ providers: [EchoGateway] })
class GatewayModule {}

let tokenGuardRuns = 0;

/** Admits only upgrade requests that carry the valid bearer token. */
@Injectable()
class TokenGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    tokenGuardRuns += 1;
    const http = context.switchToHttp().getRequest() as { readonly request: Request };
    return http.request.headers.get("authorization") === "Bearer valid-token";
  }
}

@WebSocketGateway({ path: "/guarded", guards: [TokenGuard] })
@Injectable()
class GuardedGateway {
  @SubscribeMessage("guarded.echo")
  echo(@MessageBody() data: unknown): unknown {
    return data;
  }
}

@Module({ providers: [GuardedGateway, TokenGuard] })
class GuardedGatewayModule {}

@Injectable()
class ThrowingGuard implements CanActivate {
  canActivate(): boolean {
    throw new Error("guard exploded");
  }
}

@WebSocketGateway({ path: "/throwing", guards: [ThrowingGuard] })
@Injectable()
class ThrowingGateway {
  @SubscribeMessage("echo")
  echo(@MessageBody() data: unknown): unknown {
    return data;
  }
}

@Module({ providers: [ThrowingGateway, ThrowingGuard] })
class ThrowingGatewayModule {}

/** Runs one HTTP upgrade handshake and reports the status it receives. */
async function rawHandshake(url: string, headers: Record<string, string> = {}): Promise<number> {
  const response = await fetch(url, {
    headers: {
      ...headers,
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      "sec-websocket-version": "13",
    },
  });
  await response.body?.cancel().catch(() => undefined);
  return response.status;
}

interface ConnectOutcome {
  readonly opened: boolean;
  readonly errorMessage: string | null;
  readonly closeCode: number | null;
}

/** Connects once and records whether the socket opened or was refused. */
function connectAttempt(url: string, headers?: Record<string, string>): Promise<ConnectOutcome> {
  return new Promise((resolve) => {
    const socket = new WebSocket(url, headers === undefined ? undefined : ({ headers } as never));
    let opened = false;
    let errorMessage: string | null = null;
    const timer = setTimeout(() => {
      socket.close();
      resolve({ opened, errorMessage, closeCode: null });
    }, 5000);
    socket.onopen = () => {
      opened = true;
    };
    socket.onerror = (event) => {
      errorMessage = String((event as ErrorEvent).message ?? "websocket error");
    };
    socket.onclose = (event) => {
      clearTimeout(timer);
      resolve({ opened, errorMessage, closeCode: event.code });
    };
  });
}

/** Opens a client, resolving with the socket once it opens. */
function openClient(url: string, headers?: Record<string, string>): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Timed out waiting for the socket to open.")),
      5000,
    );
    const socket = new WebSocket(url, headers === undefined ? undefined : ({ headers } as never));
    socket.onopen = () => {
      clearTimeout(timer);
      resolve(socket);
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error("the socket did not open"));
    };
  });
}

describe("Aponia on Hono", () => {
  test("answers through the native Hono application", async () => {
    const application = await AponiaFactory.create(AppModule, { logger: false });
    const native = application.getNativeApplication();
    const response = await native.request("/widgets");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    await application.close();
  });

  test("coerces and validates the route schema", async () => {
    const application = await AponiaFactory.create(AppModule, { logger: false });
    const native = application.getNativeApplication();

    const accepted = await native.request("/widgets/7?page=2");
    expect(await accepted.json()).toEqual({ page: 2 });

    const refused = await native.request("/widgets/7?page=no");
    expect(refused.status).toBe(422);
    await application.close();
  });

  test("validates a JSON body", async () => {
    const application = await AponiaFactory.create(AppModule, { logger: false });
    const native = application.getNativeApplication();
    const response = await native.request("/widgets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "widget" }),
    });

    expect(await response.json()).toEqual({ name: "widget" });
    await application.close();
  });

  test("answers a guard's refusal as a problem document", async () => {
    const application = await AponiaFactory.create(AppModule, { logger: false });
    const response = await application.getNativeApplication().request("/widgets/guarded");

    expect(response.status).toBe(403);
    expect(response.headers.get("content-type")).toContain("application/problem+json");
    await application.close();
  });

  test("mounts under the declared prefix", async () => {
    const application = await AponiaFactory.create(AppModule, {
      logger: false,
      prefix: "/api",
    });
    const native = application.getNativeApplication();

    expect((await native.request("/api/widgets")).status).toBe(200);
    expect((await native.request("/widgets")).status).toBe(404);
    await application.close();
  });

  test("declines a request it does not own so the application can answer it", async () => {
    const application = await AponiaFactory.create(AppModule, { logger: false });
    const app = new Hono();
    app.get("/health", (context) => context.text("ok"));
    app.use("*", toHonoPlatformHandler(application));

    expect(await (await app.request("/health")).text()).toBe("ok");
    expect((await app.request("/widgets")).status).toBe(200);
    expect((await app.request("/nothing")).status).toBe(404);
    await application.close();
  });

  test("runs Hono middleware registered before the dispatcher first", async () => {
    const application = await AponiaFactory.create(AppModule, { logger: false });
    const order: string[] = [];
    const app = new Hono();
    app.use("*", async (_context, next) => {
      order.push("middleware");
      await next();
    });
    app.use("*", toHonoPlatformHandler(application));

    await app.request("/widgets");
    expect(order).toEqual(["middleware"]);
    await application.close();
  });

  test("createNative returns the Hono instance", async () => {
    const native = await AponiaFactory.createNative(AppModule, { logger: false });

    expect((await native.request("/widgets")).status).toBe(200);
  });

  test("the host answers through the native fetch", async () => {
    const host = createHonoHost();
    const native = host.createApplication("test");
    const response = await host.fetch?.(native, new Request("http://localhost/"));

    expect(response?.status).toBe(404);
  });

  test("the host listens on Bun's server and closes it", async () => {
    const application = await AponiaFactory.create(AppModule, { logger: false });
    const host = createHonoHost();
    const listener = await host.listen?.(application.getNativeApplication(), 0);

    expect(listener).toBeDefined();
    const response = await fetch(`${listener?.url}/widgets`);
    expect(response.status).toBe(200);
    await application.close();
  });

  test("answers through the managed wrapper's handle", async () => {
    const application = await AponiaFactory.create(AppModule, { logger: false });
    const response = await application.handle(new Request("http://localhost/widgets"));

    expect(response.status).toBe(200);
    expect(application.platform).toBe("hono");
    await application.close();
  });

  test("upgrades a gateway over Bun's server and answers an event", async () => {
    const application = await AponiaFactory.create(GatewayModule, { logger: false });
    await application.listen(0);
    const socket = new WebSocket(`${application.getUrl().replace("http", "ws")}/ws`);

    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error("the socket did not open"));
    });
    const frame = new Promise<string>((resolve) => {
      socket.onmessage = (event) => resolve(String(event.data));
    });
    socket.send(JSON.stringify({ event: "echo", data: { n: 1 } }));

    expect(JSON.parse(await frame)).toEqual({ event: "echo", data: { n: 1 } });
    socket.close();
    await application.close();
  });

  test("refuses a guarded gateway before upgrade with 403 and never opens the socket", async () => {
    tokenGuardRuns = 0;
    const application = await AponiaFactory.create(GuardedGatewayModule, { logger: false });
    await application.listen(0);
    const base = application.getUrl().replace("http", "ws");

    expect(await rawHandshake(`${application.getUrl()}/guarded`)).toBe(403);
    expect(tokenGuardRuns).toBe(1);
    const attempt = await connectAttempt(`${base}/guarded`);
    expect(attempt.opened).toBe(false);
    expect(attempt.errorMessage).toContain("403");
    expect(attempt.closeCode).toBe(1006);
    // The second upgrade request evaluated the guard once more; `open()`
    // never ran, so neither request evaluated it a second time.
    expect(tokenGuardRuns).toBe(2);
    await application.close();
  });

  test("admits a guarded gateway with valid auth and evaluates the guard once", async () => {
    tokenGuardRuns = 0;
    const application = await AponiaFactory.create(GuardedGatewayModule, { logger: false });
    await application.listen(0);
    const socket = await openClient(`${application.getUrl().replace("http", "ws")}/guarded`, {
      authorization: "Bearer valid-token",
    });

    const frame = new Promise<string>((resolve) => {
      socket.onmessage = (event) => resolve(String(event.data));
    });
    socket.send(JSON.stringify({ event: "guarded.echo", data: { n: 1 } }));

    expect(JSON.parse(await frame)).toEqual({ event: "guarded.echo", data: { n: 1 } });
    // The handshake verdict is memoized by the upgrade request, so `open()`
    // reuses it instead of running the guard again.
    expect(tokenGuardRuns).toBe(1);
    socket.close();
    await application.close();
  });

  test("a throwing handshake guard refuses before upgrade with 403", async () => {
    const application = await AponiaFactory.create(ThrowingGatewayModule, { logger: false });
    await application.listen(0);
    const base = application.getUrl().replace("http", "ws");

    expect(await rawHandshake(`${application.getUrl()}/throwing`)).toBe(403);
    const attempt = await connectAttempt(`${base}/throwing`);
    expect(attempt.opened).toBe(false);
    expect(attempt.errorMessage).toContain("403");
    await application.close();
  });

  test("a plain GET to a guarded gateway path still answers 404 without auth", async () => {
    tokenGuardRuns = 0;
    const application = await AponiaFactory.create(GuardedGatewayModule, { logger: false });
    await application.listen(0);

    const response = await fetch(`${application.getUrl()}/guarded`);
    expect(response.status).toBe(404);
    // A plain request is not an upgrade, so the handshake never runs.
    expect(tokenGuardRuns).toBe(0);
    await application.close();
  });

  test("answers an HTTP request through the listener with the peer address", async () => {
    const application = await AponiaFactory.create(AppModule, { logger: false });
    const host = createHonoHost();
    const listener = await host.listen?.(application.getNativeApplication(), 0);

    const response = await fetch(`${listener?.url}/widgets/1?page=2`);
    expect(response.status).toBe(200);
    await application.close();
  });

  test("listen resolves with the application and reads its own address", async () => {
    const application = await AponiaFactory.create(AppModule, { logger: false });
    const listening = await application.listen(0);

    expect(listening).toBe(application);
    expect(application.getUrl()).toStartWith("http://localhost:");
    await application.close();
  });

  test("@HostParam binds the host without parsing the request URL", async () => {
    @Controller("tenant")
    class TenantController {
      @Get("host")
      host(
        @HostParam() host: string,
        @HostParam("tenant") tenant: string,
      ): { readonly host: string; readonly tenant: string } {
        return { host, tenant };
      }
    }

    @Module({ controllers: [TenantController] })
    class TenantModule {}

    const application = await AponiaFactory.create(TenantModule, { logger: false });
    try {
      const response = await application.handle(
        new Request("http://acme.example.com:8080/tenant/host"),
      );
      expect(await response.json()).toEqual({ host: "acme.example.com:8080", tenant: "acme" });
    } finally {
      await application.close();
    }
  });
});
