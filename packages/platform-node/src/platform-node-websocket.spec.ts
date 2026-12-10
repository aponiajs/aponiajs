import { describe, expect, test } from "bun:test";
import { WebSocket } from "ws";
import {
  ConnectedSocket,
  Controller,
  Get,
  Injectable,
  MessageBody,
  Module,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  type CanActivate,
  type ExecutionContext,
  type GatewayServer,
  type GatewaySocket,
} from "@aponiajs/common";
import { AponiaFactory } from "./index.ts";
import { createBootstrapFactory } from "./application/bootstrap.ts";
import { createNodeHost } from "./host/node-host.ts";

const guardCalls: (string | null)[] = [];

/** Admits only an upgrade naming the shared secret, and records every call. */
@Injectable()
class AllowGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    // `getRequest()` is the route context; its `.request` is the raw upgrade
    // request, the same shape a gateway guard reads on the other platforms.
    const request = context.switchToHttp().getRequest().request as Request;
    guardCalls.push(request.headers.get("x-allow"));
    return request.headers.get("x-allow") === "yes";
  }
}

@WebSocketGateway({ path: "/ws", guards: [AllowGuard] })
@Injectable()
class EchoGateway {
  @WebSocketServer() server!: GatewayServer;

  @SubscribeMessage("ping")
  ping(@MessageBody() data: unknown): unknown {
    return data;
  }

  @SubscribeMessage("shout")
  shout(@MessageBody() data: unknown): void {
    this.server.emit("shouted", data);
  }
}

@WebSocketGateway({ path: "/origins", origins: ["https://app.test"] })
@Injectable()
class OriginsGateway {
  // The event name is distinct from the echo gateway's: the boot rejects a
  // message event two gateways both answer.
  @SubscribeMessage("origin-ping")
  ping(@MessageBody() data: unknown): unknown {
    return data;
  }
}

@WebSocketGateway({ path: "/small", maxPayloadLength: 1024 })
@Injectable()
class SmallGateway {
  @SubscribeMessage("small-ping")
  ping(@MessageBody() data: unknown): unknown {
    return data;
  }
}

@WebSocketGateway({ path: "/topics" })
@Injectable()
class TopicsGateway {
  @SubscribeMessage("join")
  join(@ConnectedSocket() socket: GatewaySocket): string {
    socket.subscribe("room");
    return "joined";
  }

  @SubscribeMessage("say")
  say(@MessageBody() data: string, @ConnectedSocket() socket: GatewaySocket): void {
    socket.publish("room", data);
  }

  @SubscribeMessage("bye")
  bye(@ConnectedSocket() socket: GatewaySocket): void {
    socket.close(1000, "Goodbye");
  }
}

@Controller("greetings")
class GreetingController {
  @Get()
  index(): string {
    return "ok";
  }
}

@Module({
  controllers: [GreetingController],
  providers: [AllowGuard, EchoGateway, OriginsGateway, SmallGateway, TopicsGateway],
})
class GatewayModule {}

/** Opens a client, resolving with the socket once it opens. */
function openClient(
  url: string,
  options?: { readonly headers?: Record<string, string> },
): Promise<WebSocket> {
  return new Promise<WebSocket>((resolve, reject) => {
    const client = new WebSocket(url, options);
    client.once("open", () => resolve(client));
    client.once("error", (error) => reject(error));
  });
}

/** Collects the next text message as parsed JSON. */
function nextMessage(
  client: WebSocket,
): Promise<{ readonly event: string; readonly data: unknown }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for a message.")), 5000);
    client.once("message", (data) => {
      clearTimeout(timer);
      const text = Buffer.isBuffer(data)
        ? data.toString("utf8")
        : Array.isArray(data)
          ? Buffer.concat(data).toString("utf8")
          : new TextDecoder().decode(data);
      resolve(JSON.parse(text) as { readonly event: string; readonly data: unknown });
    });
    client.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** Collects the next message as raw text, for publishes that carry no envelope. */
function nextRaw(client: WebSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for a message.")), 5000);
    client.once("message", (data) => {
      clearTimeout(timer);
      resolve(
        Buffer.isBuffer(data)
          ? data.toString("utf8")
          : Array.isArray(data)
            ? Buffer.concat(data).toString("utf8")
            : new TextDecoder().decode(data),
      );
    });
    client.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** Connects expecting a refusal, resolving with the HTTP status. */ function refusedStatus(
  url: string,
  options?: { readonly headers?: Record<string, string> },
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for a refusal.")), 5000);
    const client = new WebSocket(url, options);
    client.once("unexpected-response", (_request, response) => {
      clearTimeout(timer);
      resolve(response.statusCode ?? 0);
      client.close();
    });
    client.once("open", () => {
      clearTimeout(timer);
      client.close();
      reject(new Error("Expected the upgrade to be refused."));
    });
    client.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function listenOnFreePort(
  application: Awaited<ReturnType<typeof AponiaFactory.create>>,
): Promise<number> {
  await application.listen(0);
  return Number(new URL(application.getUrl()).port);
}

describe("WebSocket gateways on Node", () => {
  test("upgrades, echoes, and broadcasts through the gateway envelope", async () => {
    guardCalls.length = 0;
    const application = await AponiaFactory.create(GatewayModule, { logger: false });
    try {
      const port = await listenOnFreePort(application);
      const first = await openClient(`ws://127.0.0.1:${port}/ws`, {
        headers: { "x-allow": "yes" },
      });
      const second = await openClient(`ws://127.0.0.1:${port}/ws`, {
        headers: { "x-allow": "yes" },
      });
      try {
        const echo = nextMessage(first);
        first.send(JSON.stringify({ event: "ping", data: "hello" }));
        expect(await echo).toEqual({ event: "ping", data: "hello" });

        const shouted = nextMessage(second);
        first.send(JSON.stringify({ event: "shout", data: "all" }));
        expect(await shouted).toEqual({ event: "shouted", data: "all" });

        // The handshake guard ran once per upgrade; open() did not run it again.
        expect(guardCalls).toEqual(["yes", "yes"]);
      } finally {
        first.close();
        second.close();
      }
    } finally {
      await application.close();
    }
  });

  test("subscribes sockets to a topic, publishes to it, and closes one on request", async () => {
    const application = await AponiaFactory.create(GatewayModule, { logger: false });
    try {
      const port = await listenOnFreePort(application);
      const first = await openClient(`ws://127.0.0.1:${port}/topics`);
      const second = await openClient(`ws://127.0.0.1:${port}/topics`);
      try {
        const firstJoined = nextMessage(first);
        first.send(JSON.stringify({ event: "join", data: null }));
        expect(await firstJoined).toEqual({ event: "join", data: "joined" });

        const secondJoined = nextMessage(second);
        second.send(JSON.stringify({ event: "join", data: null }));
        expect(await secondJoined).toEqual({ event: "join", data: "joined" });

        // A publish reaches every member of the topic, as the raw data.
        const heard = nextRaw(second);
        first.send(JSON.stringify({ event: "say", data: "hello-room" }));
        expect(await heard).toBe("hello-room");

        // A handler that closes its own socket ends that socket alone.
        const closed = new Promise<void>((resolve) => {
          first.once("close", () => resolve());
        });
        first.send(JSON.stringify({ event: "bye", data: null }));
        await Promise.race([
          closed,
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("The socket did not close.")), 2000),
          ),
        ]);
        expect(first.readyState).toBe(WebSocket.CLOSED);
        expect(second.readyState).toBe(WebSocket.OPEN);
      } finally {
        first.close();
        second.close();
      }
    } finally {
      await application.close();
    }
  });

  test("refuses a guarded upgrade before it opens, with 403", async () => {
    guardCalls.length = 0;
    const application = await AponiaFactory.create(GatewayModule, { logger: false });
    try {
      const port = await listenOnFreePort(application);
      const status = await refusedStatus(`ws://127.0.0.1:${port}/ws`);
      expect(status).toBe(403);
      // The handshake evaluated the guard once; no socket ever opened.
      expect(guardCalls).toEqual([null]);
    } finally {
      await application.close();
    }
  });

  test("refuses an origin the allowlist does not name, with 403", async () => {
    const application = await AponiaFactory.create(GatewayModule, { logger: false });
    try {
      const port = await listenOnFreePort(application);
      const refused = await refusedStatus(`ws://127.0.0.1:${port}/origins`, {
        headers: { origin: "https://other.test" },
      });
      expect(refused).toBe(403);

      const allowed = await openClient(`ws://127.0.0.1:${port}/origins`, {
        headers: { origin: "https://app.test" },
      });
      try {
        const echo = nextMessage(allowed);
        allowed.send(JSON.stringify({ event: "origin-ping", data: "ok" }));
        expect(await echo).toEqual({ event: "origin-ping", data: "ok" });
      } finally {
        allowed.close();
      }
    } finally {
      await application.close();
    }
  });

  test("refuses an upgrade to a path no gateway mounts, with 404", async () => {
    const application = await AponiaFactory.create(GatewayModule, { logger: false });
    try {
      const port = await listenOnFreePort(application);
      const status = await refusedStatus(`ws://127.0.0.1:${port}/nowhere`);
      expect(status).toBe(404);
    } finally {
      await application.close();
    }
  });

  test("closes a socket whose message exceeds the gateway payload limit", async () => {
    const application = await AponiaFactory.create(GatewayModule, { logger: false });
    try {
      const port = await listenOnFreePort(application);
      const client = await openClient(`ws://127.0.0.1:${port}/small`);
      try {
        const closed = new Promise<number>((resolve) => {
          client.once("close", (code) => resolve(code));
        });
        client.send(JSON.stringify({ event: "small-ping", data: "x".repeat(2048) }));
        expect(await closed).toBe(1009);
      } finally {
        client.close();
      }
    } finally {
      await application.close();
    }
  });

  test("refuses a gateway graph at boot when ws is absent", async () => {
    // Without the peer there is no listener to upgrade through: the boot
    // refuses the graph before anything mounts.
    let error: unknown;
    try {
      await createBootstrapFactory(createNodeHost(null)).create(GatewayModule, { logger: false });
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ code: "UNSUPPORTED_PLATFORM_FEATURE" });
  });
});
