import { toFetchHandler } from "../fetch/fetch.handler.ts";
import type { FetchHandler } from "../fetch/fetch.handler.ts";
import type { ServerlessApplication } from "../interfaces/lambda.interface.ts";

/**
 * A Web Fetch handler, as a Vercel Edge Function or a Netlify Edge Function
 * exports it.
 *
 * Both hosts accept the same shape — a default export that takes a `Request`
 * and returns a `Response` — so one adapter serves both; there is no package
 * per host. The handler is `toFetchHandler` under a name that states the
 * intended host, so the entrypoint reads as its deployment target.
 */
export type EdgeHandler = FetchHandler;

/**
 * Adapts an Aponia application to a Vercel Edge Function.
 *
 * Export the result as the default export of an Edge Function file, with
 * `export const config = { runtime: "edge" }` beside it:
 *
 * ```ts
 * // api/index.ts
 * import { AponiaFactory } from "@aponiajs/platform-hono";
 * import { toVercelHandler } from "@aponiajs/serverless";
 * import { AppModule } from "../../app.module.ts";
 *
 * const application = await AponiaFactory.create(AppModule, { logger: false });
 * export default toVercelHandler(application);
 * export const config = { runtime: "edge" };
 * ```
 *
 * Edge runtimes restrict Node APIs: a feature package that uses one —
 * `node:fs`, `node:net`, `node:crypto` outside the Web Crypto surface —
 * fails on the edge even though it boots in-process. Boot the application on
 * a fetch-native platform (Hono or H3) and keep Node-only packages out of
 * the graph; `Bun.*` APIs are unavailable too.
 *
 * @param application - The application whose `handle` answers each request.
 * @returns A handler the Edge Function exports as its default.
 */
export function toVercelHandler(application: ServerlessApplication): EdgeHandler {
  return toFetchHandler(application);
}

/**
 * Adapts an Aponia application to a Netlify Edge Function.
 *
 * Export the result as the default export of an Edge Function file, with
 * `export const config = { path: "/*" }` beside it:
 *
 * ```ts
 * // netlify/edge-functions/api.ts
 * import { AponiaFactory } from "@aponiajs/platform-hono";
 * import { toNetlifyHandler } from "@aponiajs/serverless";
 * import { AppModule } from "../../app.module.ts";
 *
 * const application = await AponiaFactory.create(AppModule, { logger: false });
 * export default toNetlifyHandler(application);
 * export const config = { path: "/*" };
 * ```
 *
 * The same edge restrictions apply as for Vercel: boot on a fetch-native
 * platform and keep Node-only packages out of the graph.
 *
 * @param application - The application whose `handle` answers each request.
 * @returns A handler the Edge Function exports as its default.
 */
export function toNetlifyHandler(application: ServerlessApplication): EdgeHandler {
  return toFetchHandler(application);
}
