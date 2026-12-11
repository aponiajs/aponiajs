/**
 * What produced a generated route-map module.
 *
 * The route map is the client half of what `aponia build` lowers: where the
 * descriptor module says how the platform boots a module, the route map says
 * what routes the application serves, with the schema values a typed client
 * reads back. Only the framework stamp is recorded, because the map is
 * platform-neutral — the Elysia version a descriptor records has nothing to do
 * with a route a Hono or H3 application serves.
 */
export interface RouteMapProvenance {
  readonly framework: string;
}

/** A controller the emitter left out of the generated route map, and why. */
export interface DeclinedRouteMapController {
  readonly kind: "controller";
  /** The controller class name exactly as declared. */
  readonly controller: string;
  /** The file that declares the controller. */
  readonly file: string;
  readonly reason: string;
}

/**
 * A generated route-map module.
 *
 * `source` is always present: an application with no emittable controller still
 * gets a map with no routes, so the client refuses it loudly against the live
 * route table instead of reading a file the previous build left behind. The
 * declined controllers are reported rather than fatal, because a declined
 * controller keeps answering through the application's own routes — the map
 * simply cannot name it, and the freshness check excuses exactly those
 * controllers.
 */
export interface EmittedRouteMap {
  readonly source: string;
  readonly declined: readonly DeclinedRouteMapController[];
}
