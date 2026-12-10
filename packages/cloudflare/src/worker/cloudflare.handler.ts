import type { RouteContext } from "@aponiajs/common";
import type {
  CloudflareApplicationLike,
  CloudflareEnv,
  CloudflareExecutionContext,
  CloudflareFetchHandler,
  CloudflareHandlerOptions,
} from "../interfaces/cloudflare.interface.ts";

/**
 * Adapts an Aponia application to the Cloudflare Workers `fetch` handler.
 *
 * The application already answers `Request` with `Response`; this binds the
 * application and threads the Worker's `env` and `ctx` through: `env`
 * (KV, D1, R2, Durable Object namespaces, secrets, vars) arrives as the
 * request context's `native` value on the Cloudflare host, and
 * `ctx.waitUntil` arrives as `HostRequestInfo.waitUntil`, so background work
 * the application schedules survives the response.
 *
 * WebSocket upgrades are forwarded to the Durable Object when
 * `options.forwardUpgrade` is set; without it, an upgrade for a recorded
 * gateway path is answered by the application itself with `426`, because the
 * fetch host cannot open a socket.
 *
 * @param application - The booted application whose `handle` answers each request.
 * @param options - The upgrade forwarder, when gateways live in a Durable Object.
 * @returns A handler the Worker exports as `{ fetch: handler }`.
 */
export function toCloudflareHandler(
  application: CloudflareApplicationLike,
  options: CloudflareHandlerOptions = {},
): CloudflareFetchHandler {
  const fetch = async (
    request: Request,
    env: CloudflareEnv,
    ctx: CloudflareExecutionContext,
  ): Promise<Response> => {
    if (
      options.forwardUpgrade !== undefined &&
      request.headers.get("upgrade")?.toLowerCase() === "websocket"
    ) {
      return await options.forwardUpgrade(request, env);
    }
    const info = {
      native: env,
      ...(ctx.waitUntil === undefined ? {} : { waitUntil: ctx.waitUntil }),
    };
    return await application.handle(request, info);
  };
  return fetch;
}

/**
 * Reads the Worker's bindings from a route context.
 *
 * The handler threads `env` through as the context's `native` value, so a
 * handler reads KV, D1, R2, Durable Object namespaces, secrets, and vars
 * from the context instead of `process.env`, which does not exist on
 * Workers. A context the Cloudflare handler never touched answers
 * `undefined`.
 *
 * @param context - The route context the handler received.
 * @returns The Worker's `env`, or `undefined` when the context carries none.
 */
export function cloudflareEnv(context: RouteContext): CloudflareEnv | undefined {
  const native = (context as { readonly native?: unknown }).native;
  if (typeof native !== "object" || native === null) {
    return undefined;
  }
  return native as CloudflareEnv;
}

/**
 * Builds the Workers entrypoint object for a booted application.
 *
 * Export the result from the Worker's entrypoint module:
 *
 * ```ts
 * export default defineCloudflareWorker(application);
 * ```
 *
 * @param application - The booted application whose `handle` answers each request.
 * @param options - The upgrade forwarder, when gateways live in a Durable Object.
 * @returns The `{ fetch }` entrypoint.
 */
export function defineCloudflareWorker(
  application: CloudflareApplicationLike,
  options: CloudflareHandlerOptions = {},
): { readonly fetch: CloudflareFetchHandler } {
  return Object.freeze({ fetch: toCloudflareHandler(application, options) });
}
