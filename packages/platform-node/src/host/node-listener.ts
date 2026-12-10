import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { RequestPipeline } from "@aponiajs/common";
import { incomingMessageToRequest } from "./request-conversion.ts";
import { writeResponse } from "./response-conversion.ts";
import { NodeWebSocketRuntime, type WsModule } from "./node-websocket.ts";
import type { NodeApplication } from "./node-application.ts";

/** The listener a bound application keeps, shared with the shutdown plan. */
export interface NodeListener {
  /** The address the application is listening on. */
  readonly url: string;
  /** The Node server object `getHttpServer()` returns. */
  readonly server: Server;
  /** Stops the listener; `force` terminates live connections. */
  close(force?: boolean): Promise<void>;
}

/**
 * Binds a Node `http` server for a booted application.
 *
 * The server answers HTTP through the application's `fetch`, after the
 * request pipeline when the boot installed one. Static fast-dispatch routes
 * answer from the table the boot compiled, but only when no pipeline is
 * installed — the pipeline's `next` calls `fetch` directly, so a pipelined
 * request reaches the same static routes through the router instead. Upgrade
 * requests go to the WebSocket runtime when `ws` loaded; without it, or for a
 * path no gateway mounts, the socket is refused.
 *
 * @param application - The booted native application.
 * @param port - The port to bind, or `0` for one the runtime picks.
 * @param pipeline - The request pipeline the boot installed, when any.
 * @param staticRoutes - The O(1) static route table the boot compiled, when any.
 * @param wsModule - The loaded `ws` peer, or `undefined` when it is absent.
 * @returns The listener.
 */
export async function createNodeListener(
  application: NodeApplication,
  port: number,
  pipeline: RequestPipeline | undefined,
  staticRoutes:
    | Readonly<Record<string, Response | ((request: Request) => Response | Promise<Response>)>>
    | undefined,
  wsModule: WsModule | undefined,
): Promise<NodeListener> {
  const runtime =
    wsModule === undefined
      ? undefined
      : new NodeWebSocketRuntime(wsModule, application.gatewayOptions);
  runtime?.startSweep();

  const server = createServer((request, response) => {
    void handleHttp(request, response).catch(() => {
      if (!response.headersSent) {
        response.writeHead(500, { "content-type": "application/problem+json" });
        response.end(
          JSON.stringify({
            type: "about:blank",
            title: "Internal Server Error",
            status: 500,
            detail: "The request could not be completed.",
            code: "INTERNAL_SERVER_ERROR",
          }),
        );
        return;
      }
      response.destroy();
    });
  });
  server.on("upgrade", (request, socket, head) => {
    if (runtime === undefined) {
      socket.on("error", () => undefined);
      socket.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    runtime.upgrade(request, socket, head, application.gateways);
  });

  async function handleHttp(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const webRequest = incomingMessageToRequest(request);
    const info = {
      ip: request.socket.remoteAddress,
      native: request,
    };
    let answer: Response;
    if (pipeline !== undefined) {
      answer = await pipeline(webRequest, (current) => application.fetch(current, info));
    } else if (staticRoutes !== undefined && webRequest.method === "GET") {
      // The compiled table only holds GET-only single-route paths, and its
      // wrapper answers 404 for any other method, so only a GET request
      // consults it; every other method falls through to the router, which
      // also answers HEAD through a GET route when no HEAD route is mounted.
      const pathname = pathnameOf(webRequest);
      const fast =
        staticRoutes[pathname] ??
        (pathname.length > 1 && pathname.endsWith("/")
          ? staticRoutes[pathname.slice(0, -1)]
          : undefined);
      if (fast !== undefined) {
        answer = typeof fast === "function" ? await fast(webRequest) : fast;
      } else {
        answer = await application.fetch(webRequest, info);
      }
    } else {
      answer = await application.fetch(webRequest, info);
    }
    await writeResponse(answer, response, webRequest.method);
  }

  const bound = await new Promise<Server>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => {
      server.removeListener("error", reject);
      resolve(server);
    });
  });
  const address = bound.address();
  const boundPort = typeof address === "object" && address !== null ? address.port : port;
  return {
    url: `http://localhost:${boundPort}`,
    server: bound,
    close: async (force) => {
      runtime?.close(force === true);
      bound.closeIdleConnections();
      if (force === true) {
        bound.closeAllConnections();
      }
      await new Promise<void>((resolve) => {
        bound.close(() => resolve());
      });
    },
  };
}

/** Reads the request path from a Web request URL. */
function pathnameOf(request: Request): string {
  const url = new URL(request.url);
  return url.pathname;
}
