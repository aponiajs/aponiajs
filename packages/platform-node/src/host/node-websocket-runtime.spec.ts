import { describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { connect, type Socket } from "node:net";
import { WebSocket } from "ws";
import * as wsModule from "ws";
import type { GatewayHooks, GatewayPlan } from "@aponiajs/common";
import { messageText, NodeWebSocketRuntime } from "./node-websocket.ts";

type Gateways = ReadonlyMap<string, { readonly plan: GatewayPlan; readonly hooks: GatewayHooks }>;

function plan(overrides: Partial<GatewayPlan> = {}): GatewayPlan {
  return { path: "/ws", handlers: [], guards: [], ...overrides };
}

function hooks(overrides: Partial<GatewayHooks> = {}): GatewayHooks {
  return {
    afterInit: () => undefined,
    open: () => undefined,
    message: () => undefined,
    close: () => undefined,
    ...overrides,
  };
}

function gateways(hooksOverride: Partial<GatewayHooks> = {}): Gateways {
  return new Map([["/ws", { plan: plan(), hooks: hooks(hooksOverride) }]]);
}

/** Runs one runtime behind a raw listener for the duration of the test. */
async function withRuntime(
  runtime: NodeWebSocketRuntime,
  gatewaysMap: Gateways,
  run: (port: number) => Promise<void>,
): Promise<void> {
  const server = createServer((_request, response) => {
    response.writeHead(404);
    response.end();
  });
  server.on("upgrade", (request, socket, head) => {
    runtime.upgrade(request, socket, head, gatewaysMap);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  try {
    await run((server.address() as { readonly port: number }).port);
  } finally {
    server.closeIdleConnections();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

/** A raw upgrade client that keeps collecting bytes after the handshake. */
function rawUpgrade(
  port: number,
): Promise<{ readonly socket: Socket; readonly received: Buffer[] }> {
  return new Promise((resolve, reject) => {
    const received: Buffer[] = [];
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(
        `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("Timed out waiting for an upgrade answer."));
    }, 5000);
    socket.on("data", (chunk) => {
      received.push(Buffer.from(chunk));
    });
    socket.once("data", () => {
      clearTimeout(timer);
      resolve({ socket, received });
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** Resolves when the socket closes, or `false` when the wait times out. */
function waitForClose(socket: Socket, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    socket.once("close", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

function openClient(port: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const client = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    client.once("open", () => resolve(client));
    client.once("error", reject);
  });
}

describe("messageText", () => {
  test("reads a string, a buffer, a buffer list, and an array buffer", () => {
    expect(messageText("hello")).toBe("hello");
    expect(messageText(Buffer.from("hello", "utf8"))).toBe("hello");
    expect(messageText([Buffer.from("he"), Buffer.from("llo")])).toBe("hello");
    expect(messageText(new TextEncoder().encode("hello").buffer)).toBe("hello");
  });
});

describe("NodeWebSocketRuntime", () => {
  test("answers 403 when the handshake itself throws", async () => {
    const runtime = new NodeWebSocketRuntime(wsModule, {}, 50);
    const throwing = gateways({
      handshake: async () => {
        throw new Error("boom");
      },
    });
    await withRuntime(runtime, throwing, async (port) => {
      const { socket, received } = await rawUpgrade(port);
      expect(Buffer.concat(received).toString("utf8").startsWith("HTTP/1.1 403")).toBe(true);
      socket.destroy();
    });
    runtime.close(true);
  });

  test("pings live sockets and keeps the ones that answer", async () => {
    const runtime = new NodeWebSocketRuntime(wsModule, { sendPings: true }, 50);
    runtime.startSweep();
    try {
      await withRuntime(runtime, gateways(), async (port) => {
        const client = await openClient(port);
        try {
          const pinged = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(false), 2000);
            client.once("ping", () => {
              clearTimeout(timer);
              resolve(true);
            });
          });
          expect(pinged).toBe(true);
          // The client answers pings itself, so later sweeps still find it
          // alive and the socket stays open.
          await new Promise((resolve) => setTimeout(resolve, 200));
          expect(client.readyState).toBe(WebSocket.OPEN);
        } finally {
          client.close();
        }
      });
    } finally {
      runtime.close(true);
    }
  });

  test("terminates a socket that never answers a ping", async () => {
    const runtime = new NodeWebSocketRuntime(wsModule, { sendPings: true }, 50);
    runtime.startSweep();
    try {
      await withRuntime(runtime, gateways(), async (port) => {
        const { socket, received } = await rawUpgrade(port);
        expect(await waitForClose(socket, 3000)).toBe(true);
        // The first sweep pinged before the second terminated: a ping frame
        // (0x89) reached the socket ahead of the close.
        expect(Buffer.concat(received).includes(0x89)).toBe(true);
        socket.destroy();
      });
    } finally {
      runtime.close(true);
    }
  });

  test("closes a socket idle past its window with 1008", async () => {
    const runtime = new NodeWebSocketRuntime(wsModule, { idleTimeoutSeconds: 1 }, 50);
    runtime.startSweep();
    try {
      await withRuntime(runtime, gateways(), async (port) => {
        const { socket, received } = await rawUpgrade(port);
        // The server's close starts the closing handshake, which a raw
        // client that never answers leaves open; the close frame itself is
        // the observable verdict, not the socket closing.
        const framed = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), 4000);
          const check = () => {
            const frames = Buffer.concat(received);
            const closeAt = frames.indexOf(0x88);
            if (closeAt >= 0 && frames[closeAt + 2] === 0x03 && frames[closeAt + 3] === 0xf0) {
              clearTimeout(timer);
              resolve(true);
            }
          };
          socket.on("data", check);
          check();
        });
        expect(framed).toBe(true);
        socket.destroy();
      });
    } finally {
      runtime.close(true);
    }
  });

  test("a graceful close terminates a client that ignores the close frame", async () => {
    const runtime = new NodeWebSocketRuntime(wsModule, { sendPings: true }, 50);
    runtime.startSweep();
    try {
      await withRuntime(runtime, gateways(), async (port) => {
        const { socket } = await rawUpgrade(port);
        // The close frame goes out at once; the grace timer terminates the
        // socket one second later because this client never answers it.
        runtime.close(false);
        expect(await waitForClose(socket, 3000)).toBe(true);
        socket.destroy();
      });
    } finally {
      runtime.close(true);
    }
  });

  test("a forced close terminates live sockets", async () => {
    const runtime = new NodeWebSocketRuntime(wsModule, {}, 50);
    try {
      await withRuntime(runtime, gateways(), async (port) => {
        const client = await openClient(port);
        const closed = new Promise<void>((resolve) => {
          client.once("close", () => resolve());
        });
        runtime.close(true);
        await Promise.race([
          closed,
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("The client did not close.")), 2000),
          ),
        ]);
        expect(client.readyState).toBe(WebSocket.CLOSED);
      });
    } finally {
      runtime.close(true);
    }
  });
});
