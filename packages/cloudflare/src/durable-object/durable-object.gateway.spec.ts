import { describe, expect, test } from "bun:test";
import {
  compileGatewayPlan,
  ConnectedSocket,
  createGatewayDispatcher,
  Injectable,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  type CanActivate,
  type GatewayHooks,
  type GatewayPlan,
  type GatewaySocket,
} from "@aponiajs/common";
import { createAponiaDurableObject } from "./durable-object.gateway.ts";
import type {
  DurableObjectGatewayOptions,
  DurableObjectStateLike,
  WebSocketPairLike,
} from "../interfaces/cloudflare.interface.ts";

/** A `WebSocket` stand-in the object accepts and sends through. */
class FakeSocket extends EventTarget {
  readonly sent: string[] = [];
  closed?: { readonly code: number; readonly reason: string };

  send(data: string): void {
    this.sent.push(data);
  }

  close(code = 1000, reason = ""): void {
    this.closed = { code, reason };
    this.dispatchEvent(new Event("close"));
  }
}

/** A `DurableObjectState` stand-in that records accepted sockets. */
class FakeState implements DurableObjectStateLike {
  readonly accepted: WebSocket[] = [];

  acceptWebSocket(webSocket: WebSocket): void {
    this.accepted.push(webSocket);
  }
}

@WebSocketGateway({ path: "/ws" })
@Injectable()
class EchoGateway {
  connected = 0;
  disconnected = 0;

  @SubscribeMessage("ping")
  ping(@MessageBody() data: unknown): unknown {
    return data;
  }

  handleConnection(): void {
    this.connected += 1;
  }

  handleDisconnect(): void {
    this.disconnected += 1;
  }
}

@WebSocketGateway({ path: "/ws", origins: ["https://app.test"] })
@Injectable()
class OriginGateway {
  @SubscribeMessage("ping")
  ping(@MessageBody() data: unknown): unknown {
    return data;
  }
}

class RefusingGuard implements CanActivate {
  canActivate(): boolean {
    return false;
  }
}

function hooksOf(
  gateway: new () => object,
  guards: readonly CanActivate[] = [],
): { readonly plan: GatewayPlan; readonly hooks: GatewayHooks } {
  const plan = compileGatewayPlan(gateway);
  if (plan === undefined) {
    throw new Error("expected a gateway plan");
  }
  const instance = new gateway();
  return { plan, hooks: createGatewayDispatcher(instance, plan, guards) };
}

function upgradeRequest(path: string, headers?: Record<string, string>): Request {
  return new Request(`http://localhost${path}`, {
    headers: { upgrade: "websocket", connection: "Upgrade", ...headers },
  });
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
  Object.defineProperty(response, "status", { value: 101 });
  return response;
}

function testOptions(captured: { client?: WebSocket }): DurableObjectGatewayOptions {
  return {
    createPair: (): WebSocketPairLike => {
      const client = new FakeSocket();
      const server = new FakeSocket();
      return { 0: client as unknown as WebSocket, 1: server as unknown as WebSocket };
    },
    createUpgradeResponse: (client) => {
      captured.client = client;
      return switchingProtocols();
    },
  };
}

describe("createAponiaDurableObject", () => {
  test("throws when no gateway is recorded for the path", () => {
    const gateways = new Map([["/ws", hooksOf(EchoGateway)]]);
    expect(() => createAponiaDurableObject(gateways, "/other")).toThrow(
      'No gateway is recorded for "/other"',
    );
  });

  test("answers a request for another path with 404", async () => {
    const gateways = new Map([["/ws", hooksOf(EchoGateway)]]);
    const DurableObject = createAponiaDurableObject(gateways, "/ws", testOptions({}));
    const object = new DurableObject(new FakeState());
    expect((await object.fetch(upgradeRequest("/other"))).status).toBe(404);
  });

  test("answers a request without an upgrade header with 426", async () => {
    const gateways = new Map([["/ws", hooksOf(EchoGateway)]]);
    const DurableObject = createAponiaDurableObject(gateways, "/ws", testOptions({}));
    const object = new DurableObject(new FakeState());
    expect((await object.fetch(new Request("http://localhost/ws"))).status).toBe(426);
  });

  test("refuses an upgrade from an origin outside the allowlist with 403", async () => {
    const gateways = new Map([["/ws", hooksOf(OriginGateway)]]);
    const DurableObject = createAponiaDurableObject(gateways, "/ws", testOptions({}));
    const object = new DurableObject(new FakeState());
    const missing = await object.fetch(upgradeRequest("/ws"));
    expect(missing.status).toBe(403);
    const wrong = await object.fetch(upgradeRequest("/ws", { origin: "https://evil.test" }));
    expect(wrong.status).toBe(403);
    const allowed = await object.fetch(upgradeRequest("/ws", { origin: "https://app.test" }));
    expect(allowed.status).toBe(101);
  });

  test("refuses an upgrade a handshake guard denies with 403, before any socket opens", async () => {
    const gateways = new Map([["/ws", hooksOf(EchoGateway, [new RefusingGuard()])]]);
    const state = new FakeState();
    const DurableObject = createAponiaDurableObject(gateways, "/ws", testOptions({}));
    const object = new DurableObject(state);
    const response = await object.fetch(upgradeRequest("/ws"));
    expect(response.status).toBe(403);
    expect(state.accepted).toHaveLength(0);
  });

  test("upgrades an admitted socket, accepts it, and echoes the envelope", async () => {
    const instance = new EchoGateway();
    const plan = compileGatewayPlan(EchoGateway);
    if (plan === undefined) {
      throw new Error("expected a gateway plan");
    }
    const hooks = createGatewayDispatcher(instance, plan, []);
    const gateways = new Map([["/ws", { plan, hooks }]]);
    const captured: { client?: WebSocket } = {};
    const state = new FakeState();
    const DurableObject = createAponiaDurableObject(gateways, "/ws", testOptions(captured));
    const object = new DurableObject(state);
    const response = await object.fetch(upgradeRequest("/ws"));
    expect(response.status).toBe(101);
    expect(state.accepted).toHaveLength(1);
    expect(captured.client).not.toBeUndefined();
    expect(instance.connected).toBe(1);
    const server = state.accepted[0] as unknown as FakeSocket;
    await object.webSocketMessage!(
      server as unknown as WebSocket,
      JSON.stringify({ event: "ping", data: "hello" }),
    );
    expect(server.sent).toEqual([JSON.stringify({ event: "ping", data: "hello" })]);
  });

  test("answers an unknown event with an exception frame and no stack", async () => {
    const gateways = new Map([["/ws", hooksOf(EchoGateway)]]);
    const state = new FakeState();
    const DurableObject = createAponiaDurableObject(gateways, "/ws", testOptions({}));
    const object = new DurableObject(state);
    await object.fetch(upgradeRequest("/ws"));
    const server = state.accepted[0] as unknown as FakeSocket;
    await object.webSocketMessage!(
      server as unknown as WebSocket,
      JSON.stringify({ event: "nope", data: null }),
    );
    expect(server.sent).toHaveLength(1);
    const frame = JSON.parse(server.sent[0]!) as { readonly event: string; readonly data: unknown };
    expect(frame.event).toBe("exception");
    expect(JSON.stringify(frame.data)).not.toContain("Error");
  });

  test("re-runs open for a socket the rebuilt instance has never seen", async () => {
    const instance = new EchoGateway();
    const plan = compileGatewayPlan(EchoGateway);
    if (plan === undefined) {
      throw new Error("expected a gateway plan");
    }
    const hooks = createGatewayDispatcher(instance, plan, []);
    const gateways = new Map([["/ws", { plan, hooks }]]);
    const state = new FakeState();
    const DurableObject = createAponiaDurableObject(gateways, "/ws", testOptions({}));
    const first = new DurableObject(state);
    await first.fetch(upgradeRequest("/ws"));
    expect(instance.connected).toBe(1);
    const server = state.accepted[0] as unknown as WebSocket;
    // The object hibernated and woke: a new instance holds the same socket.
    const second = new DurableObject(state);
    await second.webSocketMessage!(server, JSON.stringify({ event: "ping", data: "resumed" }));
    expect(instance.connected).toBe(2);
    expect((server as unknown as FakeSocket).sent).toEqual([
      JSON.stringify({ event: "ping", data: "resumed" }),
    ]);
  });

  test("runs the disconnect lifecycle when the runtime closes a socket", async () => {
    const instance = new EchoGateway();
    const plan = compileGatewayPlan(EchoGateway);
    if (plan === undefined) {
      throw new Error("expected a gateway plan");
    }
    const hooks = createGatewayDispatcher(instance, plan, []);
    const gateways = new Map([["/ws", { plan, hooks }]]);
    const state = new FakeState();
    const DurableObject = createAponiaDurableObject(gateways, "/ws", testOptions({}));
    const object = new DurableObject(state);
    await object.fetch(upgradeRequest("/ws"));
    const server = state.accepted[0] as unknown as WebSocket;
    await object.webSocketClose!(server, 1000, "done", true);
    expect(instance.disconnected).toBe(1);
  });

  test("closes a socket the runtime reports an error for", async () => {
    const gateways = new Map([["/ws", hooksOf(EchoGateway)]]);
    const state = new FakeState();
    const DurableObject = createAponiaDurableObject(gateways, "/ws", testOptions({}));
    const object = new DurableObject(state);
    await object.fetch(upgradeRequest("/ws"));
    const server = state.accepted[0] as unknown as FakeSocket;
    await object.webSocketError!(server as unknown as WebSocket, new Error("boom"));
    expect(server.closed).toEqual({ code: 1011, reason: "Internal error" });
  });

  test("fails loudly when WebSocketPair is absent and no pair factory is given", async () => {
    const gateways = new Map([["/ws", hooksOf(EchoGateway)]]);
    const DurableObject = createAponiaDurableObject(gateways, "/ws");
    const object = new DurableObject(new FakeState());
    const error = await object.fetch(upgradeRequest("/ws")).then(
      () => undefined,
      (caught: unknown) => caught as Error,
    );
    expect(error?.message).toContain("WebSocketPair is not available");
  });
});

/**
 * A guard that admits the first evaluation and then refuses — or throws —
 * so a resumed socket can be refused after the upgrade admitted it.
 */
class CountingGuard implements CanActivate {
  calls = 0;

  constructor(private readonly second: boolean | "throw") {}

  canActivate(): boolean {
    this.calls += 1;
    if (this.calls === 1) {
      return true;
    }
    if (this.second === "throw") {
      throw new Error("denied on resume");
    }
    return this.second;
  }
}

@WebSocketGateway({ path: "/ws" })
@Injectable()
class SocketGateway {
  @SubscribeMessage("send-it")
  sendIt(@ConnectedSocket() client: GatewaySocket): void {
    client.send("direct");
  }

  @SubscribeMessage("close-me")
  closeMe(@ConnectedSocket() client: GatewaySocket): void {
    client.close(1000, "done");
  }

  @SubscribeMessage("join")
  join(@ConnectedSocket() client: GatewaySocket): void {
    client.subscribe("room");
  }

  @SubscribeMessage("shout")
  shout(@ConnectedSocket() client: GatewaySocket, @MessageBody() data: unknown): void {
    client.publish("room", JSON.stringify({ event: "shout", data }));
  }
}

describe("resumed sockets and socket operations", () => {
  test("refuses a resumed socket whose guards now deny it, without dispatching", async () => {
    const guard = new CountingGuard(false);
    const instance = new EchoGateway();
    const plan = compileGatewayPlan(EchoGateway);
    if (plan === undefined) {
      throw new Error("expected a gateway plan");
    }
    const gateways = new Map([
      ["/ws", { plan, hooks: createGatewayDispatcher(instance, plan, [guard]) }],
    ]);
    const DurableObject = createAponiaDurableObject(gateways, "/ws", testOptions({}));
    const state = new FakeState();
    const object = new DurableObject(state);
    const first = await object.fetch(upgradeRequest("/ws"));
    expect(first.status).toBe(101);
    expect(instance.connected).toBe(1);
    const server = state.accepted[0]! as unknown as FakeSocket;

    const resumed = new DurableObject(state);
    await resumed.webSocketMessage!(
      server as unknown as WebSocket,
      JSON.stringify({
        event: "ping",
        data: "late",
      }),
    );
    expect(instance.connected).toBe(1);
    expect(server.closed).toEqual({ code: 1008, reason: "Forbidden" });
    expect(server.sent).not.toContain(JSON.stringify({ event: "ping", data: "late" }));
  });

  test("refuses a resumed socket whose guards now throw, without dispatching", async () => {
    const guard = new CountingGuard("throw");
    const instance = new EchoGateway();
    const plan = compileGatewayPlan(EchoGateway);
    if (plan === undefined) {
      throw new Error("expected a gateway plan");
    }
    const gateways = new Map([
      ["/ws", { plan, hooks: createGatewayDispatcher(instance, plan, [guard]) }],
    ]);
    const DurableObject = createAponiaDurableObject(gateways, "/ws", testOptions({}));
    const state = new FakeState();
    const object = new DurableObject(state);
    const first = await object.fetch(upgradeRequest("/ws"));
    expect(first.status).toBe(101);
    expect(instance.connected).toBe(1);
    const server = state.accepted[0]! as unknown as FakeSocket;

    const resumed = new DurableObject(state);
    await resumed.webSocketMessage!(
      server as unknown as WebSocket,
      JSON.stringify({
        event: "ping",
        data: "late",
      }),
    );
    expect(instance.connected).toBe(1);
    expect(server.closed).toBeDefined();
    expect(server.sent).not.toContain(JSON.stringify({ event: "ping", data: "late" }));
  });

  test("ignores a close for a socket the instance never saw", async () => {
    const DurableObject = createAponiaDurableObject(
      new Map([["/ws", hooksOf(EchoGateway)]]),
      "/ws",
      testOptions({}),
    );
    const object = new DurableObject(new FakeState());
    await object.webSocketClose!(new FakeSocket() as unknown as WebSocket, 1006, "", false);
  });

  test("sends, closes, subscribes, and publishes through the gateway socket", async () => {
    const DurableObject = createAponiaDurableObject(
      new Map([["/ws", hooksOf(SocketGateway)]]),
      "/ws",
      testOptions({}),
    );
    const state = new FakeState();
    const object = new DurableObject(state);
    await object.fetch(upgradeRequest("/ws"));
    await object.fetch(upgradeRequest("/ws"));
    const [a, b] = state.accepted as unknown as [FakeSocket, FakeSocket];
    const send = async (socket: FakeSocket, event: string, data: unknown): Promise<void> => {
      await object.webSocketMessage!(
        socket as unknown as WebSocket,
        JSON.stringify({
          event,
          data,
        }),
      );
    };

    await send(a, "join", null);
    await send(b, "join", null);
    await send(a, "shout", "hello room");
    expect(a.sent).toContain(JSON.stringify({ event: "shout", data: "hello room" }));
    expect(b.sent).toContain(JSON.stringify({ event: "shout", data: "hello room" }));

    await send(a, "send-it", null);
    expect(a.sent).toContain("direct");
    expect(b.sent).not.toContain("direct");

    await send(b, "close-me", null);
    expect(b.closed).toEqual({ code: 1000, reason: "done" });

    // In workerd, closing the server socket makes the runtime call
    // `webSocketClose`; the fake's close event does not reach the object,
    // so the test delivers that callback itself.
    await object.webSocketClose!(b as unknown as WebSocket, 1000, "done", true);

    await send(a, "shout", "again");
    expect(b.sent.filter((frame) => frame.includes("again"))).toHaveLength(0);
    expect(a.sent).toContain(JSON.stringify({ event: "shout", data: "again" }));
  });

  test("the default pair factory uses the runtime WebSocketPair when present", async () => {
    const holder = globalThis as { WebSocketPair?: unknown };
    const previous = holder.WebSocketPair;
    holder.WebSocketPair = class {
      readonly 0: WebSocket;
      readonly 1: WebSocket;

      constructor() {
        this[0] = new FakeSocket() as unknown as WebSocket;
        this[1] = new FakeSocket() as unknown as WebSocket;
      }
    };
    try {
      // Bun's `Response` constructor accepts a 101 status (Node's does not),
      // so the default upgrade response constructs under Bun and the fetch
      // answers 101 with the client socket; the same constructor is the
      // `workerd` shape, and a real Workers run is still the verification
      // that counts.
      const DurableObject = createAponiaDurableObject(
        new Map([["/ws", hooksOf(EchoGateway)]]),
        "/ws",
      );
      const state = new FakeState();
      const object = new DurableObject(state);
      const response = await object.fetch(upgradeRequest("/ws"));
      expect(response.status).toBe(101);
      expect(state.accepted).toHaveLength(1);
    } finally {
      if (previous === undefined) {
        delete holder.WebSocketPair;
      } else {
        holder.WebSocketPair = previous;
      }
    }
  });
});
