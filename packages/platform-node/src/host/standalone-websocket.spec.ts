import { createServer, type Server } from "node:http";
import { describe, expect, test } from "bun:test";
import { WebSocket } from "ws";
import {
  createGatewayDispatcher,
  type CanActivate,
  type ExecutionContext,
  type GatewayPlan,
} from "@aponiajs/common";
import { loadWs, messageText, NodeWebSocketRuntime } from "./node-websocket.ts";

const guardCalls: (string | null)[] = [];

/** Admits only an upgrade naming the shared header, and records every call. */
class AllowGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest().request as Request;
    guardCalls.push(request.headers.get("x-allow"));
    return request.headers.get("x-allow") === "yes";
  }
}

class EchoGateway {
  ping(data: unknown): unknown {
    return data;
  }
}

const plan: GatewayPlan = {
  path: "/ws",
  handlers: [
    {
      event: "ping",
      propertyKey: "ping",
      parameters: [{ index: 0, kind: "message-body", property: undefined }],
    },
  ],
  guards: [],
};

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

/** Resolves with the HTTP status a refused upgrade answers with. */
function refusedStatus(
  url: string,
  options?: { readonly headers?: Record<string, string> },
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const client = new WebSocket(url, options);
    client.once("unexpected-response", (_request, response) => {
      resolve(response.statusCode ?? 0);
      client.terminate();
    });
    client.once("open", () => {
      client.terminate();
      reject(new Error("socket opened, expected a refusal"));
    });
    client.once("error", (error) => reject(error));
  });
}

/** Collects the next text message. */
function nextMessage(client: WebSocket): Promise<string> {
  return new Promise<string>((resolve) => {
    client.once("message", (data) => resolve(messageText(data)));
  });
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (typeof address !== "object" || address === null) {
    throw new Error("server did not bind");
  }
  return address.port;
}

describe("NodeWebSocketRuntime as a standalone transport", () => {
  test("serves a gateway on a bare node:http server, refusing without the guard header", async () => {
    guardCalls.length = 0;
    const wsModule = await loadWs();
    expect(wsModule).toBeDefined();
    const runtime = new NodeWebSocketRuntime(wsModule!, {});
    const dispatcher = createGatewayDispatcher(new EchoGateway(), plan, [new AllowGuard()]);
    const gateways = new Map([["/ws", { plan, hooks: dispatcher }]]);
    const server = createServer();
    server.on("upgrade", (request, socket, head) =>
      runtime.upgrade(request, socket, head, gateways),
    );
    const port = await listen(server);
    const url = `ws://127.0.0.1:${port}/ws`;
    try {
      // No guard header: 403 before open, never an open-then-close.
      expect(await refusedStatus(url)).toBe(403);
      expect(guardCalls).toEqual([null]);

      // With the header: opens, the echo works, and the guard ran once.
      const client = await openClient(url, { headers: { "x-allow": "yes" } });
      try {
        client.send(JSON.stringify({ event: "ping", data: "hello" }));
        expect(await nextMessage(client)).toBe(JSON.stringify({ event: "ping", data: "hello" }));
      } finally {
        client.close();
      }
      expect(guardCalls).toEqual([null, "yes"]);
    } finally {
      runtime.close(true);
      server.close();
    }
  });
});
