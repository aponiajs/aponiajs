import { createFetchTreaty } from "./transports/fetch.ts";
import { assertRouteMapFresh, readLiveRoutes } from "./route-map.ts";
import type { ClientFetch } from "./transports/fetch.ts";
import type { ClientApplication, RouteMapArtifact } from "./route-map.ts";
import type { Treaty } from "./interfaces/treaty.interface.ts";

export type { ClientFetch } from "./transports/fetch.ts";

/**
 * What `createClient` takes beside the map and the base URL.
 *
 * `application` is the freshness check's live side: a booted application the
 * map is compared against, on any platform. Without it only the framework
 * stamp is checked, so a map that predates the application is caught only when
 * a call answers 404 — pass the application whenever it is in reach.
 * `prefix` is the application's global prefix, when it has one; it is
 * prepended to every request path. `fetch` replaces the global fetch, which is
 * what lets a test answer through `application.handle` without a port.
 */
export interface CreateClientOptions {
  readonly application?: ClientApplication;
  readonly prefix?: string;
  readonly fetch?: ClientFetch;
  readonly headers?: Record<string, string>;
}

/**
 * Builds a typed client for one route map.
 *
 * The map is the `routes.generated.ts` `aponia build` writes beside the
 * application's sources. The returned treaty only ever contains the routes the
 * map declares, with the parameter, body, query, and response types their
 * schemas infer — a wrong method, path, or parameter is a TypeScript error on
 * every platform, because the treaty is built from the map alone and the
 * transport is plain `fetch` underneath.
 *
 * Freshness is checked before anything is returned: a map from another release
 * is always refused, and a map compared against a booted application is refused
 * when its routes do not match the routes the application serves. A stale map
 * therefore fails here, with the route named, instead of answering a client's
 * calls with the platform's 404.
 *
 * @param map - The generated route map, as `routes.generated.ts` exports it.
 * @param baseUrl - The application's origin, such as `"http://localhost:3000"`.
 * @param options - The application to check freshness against, its prefix,
 * and the fetch implementation.
 * @returns The treaty: `client.users.get()`, `client.users({ id: 2 }).get()`.
 * @example
 * ```ts
 * import { createClient } from "@aponiajs/client";
 * import { routeMapArtifact } from "./routes.generated.ts";
 *
 * const client = createClient(routeMapArtifact, "http://localhost:3000", {
 *   application,
 * });
 * const users = await client.users.get();
 * ```
 */
export function createClient<const TMap extends RouteMapArtifact>(
  map: TMap,
  baseUrl: string,
  options: CreateClientOptions = {},
): Treaty<TMap> {
  const liveRoutes =
    options.application === undefined ? undefined : readLiveRoutes(options.application);
  assertRouteMapFresh(map, liveRoutes, { prefix: options.prefix });
  return createFetchTreaty(map, baseUrl, options) as Treaty<TMap>;
}
