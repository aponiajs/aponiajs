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
import { DenoWebSocketRuntime, messageText } from "./deno-websocket.ts";
import type { DenoUpgradeWebSocketFunction } from "./deno-runtime.ts";

/** A `WebSocket` stand-in the runtime wires its listeners onto. */
class FakeWebSocket extends EventTarget {
  readonly sent: string[] = [];
  closed?: { readonly code: number; readonly reason: string };

  send(data: string): void {
    this.sent.push(data);
  }

  close(code = 1000, reason = ""): void {
    this.closed = { code, reason };
    this.dispatchEvent(new Event("close"));
  }

  deliver(data: string): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

@WebSocketGateway({ path: "/ws" })
@Injectable()
class EchoGateway {
  disconnected = 0;

  @SubscribeMessage("ping")
  ping(@MessageBody() data: unknown): unknown {
    return data;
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

class ThrowingGuard implements CanActivate {
  canActivate(): never {
    throw new Error("denied");
  }
}

function planOf(gateway: new () => object): GatewayPlan {
  const plan = compileGatewayPlan(gateway);
  if (plan === undefined) {
    throw new Error("expected a gateway plan");
  }
  return plan;
}

function hooksOf(
  gateway: new () => object,
  guards: readonly CanActivate[] = [],
): { readonly plan: GatewayPlan; readonly hooks: GatewayHooks } {
  const plan = planOf(gateway);
  const instance = new gateway();
  return { plan, hooks: createGatewayDispatcher(instance, plan, guards) };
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

function runtimeWith(
  sockets: FakeWebSocket[],
  options: { readonly idleTimeoutSeconds?: number; readonly sweepIntervalMs?: number } = {},
): DenoWebSocketRuntime {
  const upgrade: DenoUpgradeWebSocketFunction = () => {
    const socket = new FakeWebSocket();
    sockets.push(socket);
    return { socket: socket as unknown as WebSocket, response: switchingProtocols() };
  };
  return new DenoWebSocketRuntime(
    upgrade,
    { idleTimeoutSeconds: options.idleTimeoutSeconds },
    options.sweepIntervalMs,
  );
}

function upgradeRequest(path: string, headers?: Record<string, string>): Request {
  return new Request(`http://localhost${path}`, {
    headers: { upgrade: "websocket", connection: "Upgrade", ...headers },
  });
}

describe("DenoWebSocketRuntime", () => {
  test("refuses an upgrade for a path no gateway mounts with 404", async () => {
    const runtime = runtimeWith([]);
    const gateways = new Map([["/ws", hooksOf(EchoGateway)]]);
    const response = await runtime.upgrade(upgradeRequest("/other"), gateways);
    expect(response.status).toBe(404);
  });

  test("refuses an upgrade from an origin outside the allowlist with 403", async () => {
    const runtime = runtimeWith([]);
    const gateways = new Map([["/ws", hooksOf(OriginGateway)]]);
    const missing = await runtime.upgrade(upgradeRequest("/ws"), gateways);
    expect(missing.status).toBe(403);
    const wrong = await runtime.upgrade(
      upgradeRequest("/ws", { origin: "https://evil.test" }),
      gateways,
    );
    expect(wrong.status).toBe(403);
    const allowed = await runtime.upgrade(
      upgradeRequest("/ws", { origin: "https://app.test" }),
      gateways,
    );
    expect(allowed.status).toBe(101);
  });

  test("refuses an upgrade a handshake guard denies with 403, before any socket opens", async () => {
    const sockets: FakeWebSocket[] = [];
    const runtime = runtimeWith(sockets);
    const gateways = new Map([["/ws", hooksOf(EchoGateway, [new RefusingGuard()])]]);
    const response = await runtime.upgrade(upgradeRequest("/ws"), gateways);
    expect(response.status).toBe(403);
    expect(sockets).toHaveLength(0);
  });

  test("refuses an upgrade a handshake guard throws on with 403", async () => {
    const sockets: FakeWebSocket[] = [];
    const runtime = runtimeWith(sockets);
    const gateways = new Map([["/ws", hooksOf(EchoGateway, [new ThrowingGuard()])]]);
    const response = await runtime.upgrade(upgradeRequest("/ws"), gateways);
    expect(response.status).toBe(403);
    expect(sockets).toHaveLength(0);
  });

  test("upgrades an admitted socket and echoes the envelope", async () => {
    const sockets: FakeWebSocket[] = [];
    const runtime = runtimeWith(sockets);
    const gateways = new Map([["/ws", hooksOf(EchoGateway)]]);
    const response = await runtime.upgrade(upgradeRequest("/ws"), gateways);
    expect(response.status).toBe(101);
    const socket = sockets[0]!;
    socket.deliver(JSON.stringify({ event: "ping", data: "hello" }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(socket.sent).toEqual([JSON.stringify({ event: "ping", data: "hello" })]);
  });

  test("answers an unknown event with an exception frame and no stack", async () => {
    const sockets: FakeWebSocket[] = [];
    const runtime = runtimeWith(sockets);
    const gateways = new Map([["/ws", hooksOf(EchoGateway)]]);
    await runtime.upgrade(upgradeRequest("/ws"), gateways);
    const socket = sockets[0]!;
    socket.deliver(JSON.stringify({ event: "nope", data: null }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(socket.sent).toHaveLength(1);
    const frame = JSON.parse(socket.sent[0]!) as { readonly event: string; readonly data: unknown };
    expect(frame.event).toBe("exception");
    expect(JSON.stringify(frame.data)).not.toContain("Error");
  });

  test("runs the disconnect lifecycle when the socket closes", async () => {
    const sockets: FakeWebSocket[] = [];
    const runtime = runtimeWith(sockets);
    const instance = new EchoGateway();
    const plan = planOf(EchoGateway);
    const hooks = createGatewayDispatcher(instance, plan, []);
    const gateways = new Map([["/ws", { plan, hooks }]]);
    await runtime.upgrade(upgradeRequest("/ws"), gateways);
    sockets[0]!.close();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(instance.disconnected).toBe(1);
  });

  test("closes a socket idle longer than the configured window with 1008", async () => {
    const sockets: FakeWebSocket[] = [];
    const runtime = runtimeWith(sockets, { idleTimeoutSeconds: 0.05, sweepIntervalMs: 10 });
    const gateways = new Map([["/ws", hooksOf(EchoGateway)]]);
    runtime.startSweep();
    try {
      await runtime.upgrade(upgradeRequest("/ws"), gateways);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(sockets[0]!.closed).toEqual({ code: 1008, reason: "Idle timeout" });
    } finally {
      runtime.close();
    }
  });

  test("a message keeps an idle socket alive", async () => {
    const sockets: FakeWebSocket[] = [];
    const runtime = runtimeWith(sockets, { idleTimeoutSeconds: 0.2, sweepIntervalMs: 10 });
    const gateways = new Map([["/ws", hooksOf(EchoGateway)]]);
    runtime.startSweep();
    try {
      await runtime.upgrade(upgradeRequest("/ws"), gateways);
      await new Promise((resolve) => setTimeout(resolve, 120));
      sockets[0]!.deliver(JSON.stringify({ event: "ping", data: "still here" }));
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(sockets[0]!.closed).toBeUndefined();
    } finally {
      runtime.close();
    }
  });
});

describe("messageText", () => {
  test("passes a string through and decodes Blob and ArrayBuffer frames", async () => {
    expect(messageText("plain")).toBe("plain");
    expect(await messageText(new Blob(["blob"]))).toBe("blob");
    expect(await messageText(new TextEncoder().encode("bytes").buffer)).toBe("bytes");
  });
});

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

describe("DenoWebSocketRuntime socket operations", () => {
  test("sends, closes, subscribes, and publishes through the gateway socket", async () => {
    const sockets: FakeWebSocket[] = [];
    const runtime = runtimeWith(sockets);
    const gateways = new Map([["/ws", hooksOf(SocketGateway)]]);
    const first = await runtime.upgrade(upgradeRequest("/ws"), gateways);
    expect(first.status).toBe(101);
    const second = await runtime.upgrade(upgradeRequest("/ws"), gateways);
    expect(second.status).toBe(101);
    const [a, b] = sockets as [FakeWebSocket, FakeWebSocket];
    const deliver = (socket: FakeWebSocket, event: string, data: unknown): void => {
      socket.deliver(JSON.stringify({ event, data }));
    };
    const wait = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

    deliver(a, "join", null);
    deliver(b, "join", null);
    await wait();
    deliver(a, "shout", "hello room");
    await wait();
    expect(a.sent).toContain(JSON.stringify({ event: "shout", data: "hello room" }));
    expect(b.sent).toContain(JSON.stringify({ event: "shout", data: "hello room" }));

    deliver(a, "send-it", null);
    await wait();
    expect(a.sent).toContain("direct");
    expect(b.sent).not.toContain("direct");

    deliver(b, "close-me", null);
    await wait();
    expect(b.closed).toEqual({ code: 1000, reason: "done" });

    // The closed socket left the topic: a later publish reaches only the
    // socket that is still attached.
    deliver(a, "shout", "again");
    await wait();
    expect(b.sent.filter((frame) => frame.includes("again"))).toHaveLength(0);
    expect(a.sent).toContain(JSON.stringify({ event: "shout", data: "again" }));
  });

  test("sweeps without closing a socket when no idle timeout is configured", async () => {
    const sockets: FakeWebSocket[] = [];
    const runtime = runtimeWith(sockets, { sweepIntervalMs: 10 });
    const gateways = new Map([["/ws", hooksOf(EchoGateway)]]);
    runtime.startSweep();
    try {
      await runtime.upgrade(upgradeRequest("/ws"), gateways);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(sockets[0]!.closed).toBeUndefined();
    } finally {
      runtime.close();
    }
  });
});

describe("messageText views and fallbacks", () => {
  test("decodes a typed-array view and stringifies any other value", async () => {
    expect(await messageText(new TextEncoder().encode("view"))).toBe("view");
    expect(await messageText(42)).toBe("42");
  });
});
