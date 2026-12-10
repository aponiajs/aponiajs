/**
 * What a stale route map means, in the order the freshness check proves it.
 *
 * `framework` is the release check: the map was built by another release than
 * the one running. `missing-route` is a route the map names that the
 * application no longer serves. `unknown-route` is a route the application
 * serves that the map does not cover and no declined controller excuses.
 */
export type StaleRouteMapReason = "framework" | "missing-route" | "unknown-route";

/**
 * A route map that cannot be trusted, refused before any request is made.
 *
 * This is a plain `Error` subclass rather than an `AponiaError`: the client
 * runs outside the framework's boot, and its failures are caller failures —
 * a map that was not regenerated after the routes changed — rather than
 * framework failures with a code in the closed `AponiaErrorCode` union. The
 * `details` are frozen and total: every field a caller needs to decide whether
 * to rebuild or to fix the application, without reading the message.
 */
export class StaleRouteMapError extends Error {
  readonly code = "STALE_ROUTE_MAP" as const;
  readonly details: Readonly<{
    readonly reason: StaleRouteMapReason;
    readonly mapFramework: string;
    readonly runningFramework: string;
    readonly method?: string;
    readonly path?: string;
    readonly controller?: string;
  }>;

  constructor(
    message: string,
    details: {
      readonly reason: StaleRouteMapReason;
      readonly mapFramework: string;
      readonly runningFramework: string;
      readonly method?: string;
      readonly path?: string;
      readonly controller?: string;
    },
  ) {
    super(message);
    this.name = "StaleRouteMapError";
    this.details = Object.freeze(details);
  }
}

/**
 * A treaty call no route in the map matches.
 *
 * The type system prevents this for a TypeScript caller — a wrong method, path,
 * or parameter is a compile-time error — so reaching it means the caller is
 * JavaScript, or the map and the application disagree about a route the
 * freshness check could not see. The message names the attempted call and
 * points at the rebuild, because a map that names no such route is either
 * stale or was built from different source than the application runs.
 */
export class ClientRouteError extends Error {
  readonly code = "UNKNOWN_CLIENT_ROUTE" as const;
  readonly details: Readonly<{ readonly method: string; readonly path: string }>;

  constructor(method: string, path: string) {
    super(
      `No route ${method} ${path} in the route map. ` +
        `Run \`aponia build\` again after the routes change, and pass the application ` +
        `to createClient so a stale map is refused at boot instead of here.`,
    );
    this.name = "ClientRouteError";
    this.details = Object.freeze({ method, path });
  }
}
