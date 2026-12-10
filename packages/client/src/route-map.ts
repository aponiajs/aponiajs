import { BOOT_DIAGNOSTICS, frameworkVersion } from "@aponiajs/common";
import type { AponiaBootDiagnostics, AponiaRouteDiagnostics, Token } from "@aponiajs/common";
import { StaleRouteMapError } from "./errors/client.exception.ts";

/**
 * One route entry in a generated route map.
 *
 * The schema slots are `unknown` here on purpose: the map is a plain value,
 * and the slots' types are recovered by the treaty type from the concrete
 * `typeof routeMapArtifact` the application imports, through
 * `InferValidatorOutput`. A hand-written map — the shape the tests use — states
 * the slots as values too, and the same inference applies.
 */
export interface RouteMapRoute {
  readonly method: string;
  readonly path: string;
  readonly controller: string;
  readonly handler: string;
  readonly params?: unknown;
  readonly query?: unknown;
  readonly body?: unknown;
  readonly headers?: unknown;
  readonly cookie?: unknown;
  readonly response?: unknown;
}

/** A controller the build could not lower into the generated route map. */
export interface DeclinedRouteMapController {
  readonly controller: string;
  readonly reason: string;
}

/**
 * A generated route map, as `routes.generated.ts` exports it.
 *
 * `framework` is the release the map was built by. `routes` are the routes the
 * build could lower, in declaration order. `declined` names the controllers it
 * could not, which the freshness check excuses: a declined controller keeps
 * answering through the application's own routes, so a live route under one is
 * expected rather than stale.
 */
export interface RouteMapArtifact {
  readonly framework: string;
  readonly routes: readonly RouteMapRoute[];
  readonly declined: readonly DeclinedRouteMapController[];
}

/** One live route, reduced to what the freshness check compares. */
export interface LiveRoute {
  readonly method: string;
  readonly path: string;
  readonly controller: string;
}

/**
 * The least an application has to be for the client to read its live routes:
 * a `get` that answers the boot-diagnostics token. A booted
 * `AponiaHttpApplication` satisfies this on every platform; the client takes
 * the structural shape rather than importing `@aponiajs/core`, which would
 * pull the container into a leaf package.
 */
export interface ClientApplication {
  get<T>(token: Token<T>): T;
}

/**
 * Reads the live route table out of a booted application, or `undefined` when
 * the application carries no boot diagnostics.
 *
 * Only routes a controller mounted from a compiled plan are read. Routes a
 * controller's own callback mounted — a native plugin's route, for example —
 * are outside the map's scope: the map only ever describes controller routes,
 * so a callback route is neither covered nor stale.
 */
export function readLiveRoutes(application: ClientApplication): readonly LiveRoute[] | undefined {
  let ref: { current?: AponiaBootDiagnostics | undefined } | undefined;
  try {
    ref = application.get(BOOT_DIAGNOSTICS);
  } catch {
    return undefined;
  }
  const routes = ref?.current?.routes;
  if (routes === undefined) {
    return undefined;
  }
  return Object.freeze(
    routes.map((entry: AponiaRouteDiagnostics): LiveRoute =>
      Object.freeze({
        method: entry.route.method,
        path: entry.route.path,
        controller: entry.controller,
      }),
    ),
  );
}

/**
 * Refuses a route map that cannot be trusted, before any request is made.
 *
 * Two checks, in order. The framework stamp is always checked: a map from
 * another release is refused even when no application is given, because a
 * release change can re-derive every route. The live check runs only when live
 * routes are given, and it is two-sided: every route in the map must be served
 * by the application, and every route the application serves must be in the map
 * or under a declined controller. A map route the application dropped would
 * answer a client's call with the platform's 404; a live route the map omits
 * means the map predates the application. Either way the failure is loud and
 * names the route, so the fix — run `aponia build` again — is evident.
 *
 * `prefix` is the application's global prefix, when it has one. Live paths are
 * recorded without it — the boot diagnostics carry the plan path — so a live
 * path is compared after the prefix is stripped from it.
 */
export function assertRouteMapFresh(
  map: RouteMapArtifact,
  liveRoutes: readonly LiveRoute[] | undefined,
  options: { readonly prefix?: string } = {},
): void {
  if (map.framework !== frameworkVersion) {
    throw new StaleRouteMapError(
      `The route map was built by AponiaJS ${map.framework}, but AponiaJS ${frameworkVersion} is running. ` +
        `Run \`aponia build\` again: a map from another release cannot be trusted.`,
      {
        reason: "framework",
        mapFramework: map.framework,
        runningFramework: frameworkVersion,
      },
    );
  }
  if (liveRoutes === undefined) {
    return;
  }

  const prefix = normalizePrefix(options.prefix);
  const live = liveRoutes.map((route) => ({
    method: route.method,
    path: stripPrefix(route.path, prefix),
    controller: route.controller,
  }));
  const declined = new Set(map.declined.map((entry) => entry.controller));

  for (const route of map.routes) {
    const served = live.some((entry) => entry.method === route.method && entry.path === route.path);
    if (served) {
      continue;
    }
    throw new StaleRouteMapError(
      `The route map names ${route.method} ${route.path} (${route.controller}.${route.handler}), ` +
        `but the application no longer serves it. Run \`aponia build\` again: a call to it would answer 404.`,
      {
        reason: "missing-route",
        mapFramework: map.framework,
        runningFramework: frameworkVersion,
        method: route.method,
        path: route.path,
        controller: route.controller,
      },
    );
  }

  for (const route of live) {
    const covered = map.routes.some(
      (entry) => entry.method === route.method && entry.path === route.path,
    );
    if (covered || declined.has(route.controller)) {
      continue;
    }
    throw new StaleRouteMapError(
      `The application serves ${route.method} ${route.path} (${route.controller}), ` +
        `but the route map does not cover it. Run \`aponia build\` again: the map predates the application.`,
      {
        reason: "unknown-route",
        mapFramework: map.framework,
        runningFramework: frameworkVersion,
        method: route.method,
        path: route.path,
        controller: route.controller,
      },
    );
  }
}

function normalizePrefix(prefix: string | undefined): string {
  if (prefix === undefined || prefix === "") {
    return "";
  }
  const trimmed = `/${prefix
    .split("/")
    .filter((part) => part.length > 0)
    .join("/")}`;
  return trimmed === "/" ? "" : trimmed;
}

function stripPrefix(path: string, prefix: string): string {
  if (prefix === "" || path === prefix) {
    return path === prefix ? "/" : path;
  }
  return path.startsWith(`${prefix}/`) ? path.slice(prefix.length) : path;
}
