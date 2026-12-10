import type { RequestPipeline } from "@aponiajs/common";
import { slicePathname } from "@aponiajs/common";
import type { DenoApplication } from "./deno-application.ts";
import type {
  DenoHttpServer,
  DenoServeFunction,
  DenoServeHandlerInfo,
  DenoUpgradeWebSocketFunction,
} from "./deno-runtime.ts";
import { DenoWebSocketRuntime } from "./deno-websocket.ts";

/** The listener a bound application keeps, shared with the shutdown plan. */
export interface DenoListener {
  /** The address the application is listening on. */
  readonly url: string;
  /** The Deno server object `getHttpServer()` returns. */
  readonly server: DenoHttpServer;
  /** Stops the listener; `force` is accepted for the shared contract and closes the server. */
  close(force?: boolean): Promise<void>;
}

/**
 * Binds a `Deno.serve` listener for a booted application.
 *
 * The server answers HTTP through the application's `fetch`, after the
 * request pipeline when the boot installed one. Static fast-dispatch routes
 * answer from the table the boot compiled, but only when no pipeline is
 * installed — the pipeline's `next` calls `fetch` directly, so a pipelined
 * request reaches the same static routes through the router instead. Upgrade
 * requests go to the WebSocket runtime when the application mounts a gateway
 * for the path; without one, or for a path no gateway mounts, the upgrade is
 * refused with `404`.
 *
 * @param application - The booted native application.
 * @param port - The port to bind, or `0` for one the runtime picks.
 * @param pipeline - The request pipeline the boot installed, when any.
 * @param staticRoutes - The O(1) static route table the boot compiled, when any.
 * @param serve - The `Deno.serve` function.
 * @param upgradeWebSocket - The `Deno.upgradeWebSocket` function, or
 * `undefined` when the host states no gateway support; upgrade requests then
 * fall through to the router and answer `404`.
 * @returns The listener.
 */
export function createDenoListener(
  application: DenoApplication,
  port: number,
  pipeline: RequestPipeline | undefined,
  staticRoutes:
    | Readonly<Record<string, Response | ((request: Request) => Response | Promise<Response>)>>
    | undefined,
  serve: DenoServeFunction,
  upgradeWebSocket: DenoUpgradeWebSocketFunction | undefined,
): DenoListener {
  const runtime =
    upgradeWebSocket === undefined
      ? undefined
      : new DenoWebSocketRuntime(upgradeWebSocket, application.gatewayOptions);
  runtime?.startSweep();

  const server = serve({
    port,
    handler: (request, info) => voidHandler(handle(request, info)),
  });

  async function handle(request: Request, info: DenoServeHandlerInfo): Promise<Response> {
    const requestInfo = { ip: info.remoteAddr.hostname };
    if (request.headers.get("upgrade")?.toLowerCase() === "websocket" && runtime !== undefined) {
      return await runtime.upgrade(request, application.gateways);
    }
    if (pipeline !== undefined) {
      return await pipeline(request, (current) => application.fetch(current, requestInfo));
    }
    if (staticRoutes !== undefined && request.method === "GET") {
      // The compiled table only holds GET-only single-route paths, and its
      // wrapper answers 404 for any other method, so only a GET request
      // consults it; every other method falls through to the router, which
      // also answers HEAD through a GET route when no HEAD route is mounted.
      const pathname = slicePathname(request.url);
      const fast =
        staticRoutes[pathname] ??
        (pathname.length > 1 && pathname.endsWith("/")
          ? staticRoutes[pathname.slice(0, -1)]
          : undefined);
      if (fast !== undefined) {
        return typeof fast === "function" ? await fast(request) : fast;
      }
    }
    return await application.fetch(request, requestInfo);
  }

  // `Deno.serve` accepts a handler that returns a `Response` or a promise of
  // one; an async handler that rejects must still answer `500` rather than
  // dropping the connection, so the rejection is caught here.
  function voidHandler(promise: Promise<Response>): Promise<Response> {
    return promise.catch(() => {
      return new Response(
        JSON.stringify({
          type: "about:blank",
          title: "Internal Server Error",
          status: 500,
          detail: "The request could not be completed.",
          code: "INTERNAL_SERVER_ERROR",
        }),
        { status: 500, headers: { "content-type": "application/problem+json" } },
      );
    });
  }

  return {
    url: `http://localhost:${server.addr.port}`,
    server,
    close: async () => {
      runtime?.close();
      await server.shutdown();
    },
  };
}
