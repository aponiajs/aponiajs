import type {
  GatewayHooks,
  GatewayPlan,
  HostRequestInfo,
  MountedRoute,
  PlatformMountOptions,
  PlatformRouteContext,
  PlatformRouteHandler,
  ResolvedMiddlewareConfig,
} from "@aponiajs/common";
import { slicePathname, stripRoutePrefix } from "@aponiajs/common";
import { compileMiddlewareConfigs, runCompiledMiddlewareChain } from "@aponiajs/core";
import type { CompiledMiddlewareConfig } from "@aponiajs/core";
import { compileRouteMatcher } from "./route-matcher.ts";
import { applySettings, LazyCloudflareRouteContext } from "./cloudflare-route-context.ts";

/** One route the boot mounted, with the handler that answers it. */
interface CloudflareRoute {
  /** The HTTP method, or `ALL` for every method. */
  readonly method: string;
  /** The mounted path pattern. */
  readonly pattern: string;
  /** The matcher the pattern compiled to. */
  readonly match: (pathname: string) => Readonly<Record<string, string>> | undefined;
  /** The shared handler for the mount. */
  readonly handler: PlatformRouteHandler;
}

/** One gateway the boot mounted, with the hooks that run it. */
export interface CloudflareGateway {
  /** The gateway's compiled plan. */
  readonly plan: GatewayPlan;
  /** The hooks the dispatcher built for the plan. */
  readonly hooks: GatewayHooks;
}

/**
 * The native application the Cloudflare platform creates.
 *
 * It owns the route table, the module middleware, and the gateways the boot
 * mounted, and answers a `Request` through them. Routing is the platform's
 * own: routes run in mount order — the boot already sorted them by
 * specificity — and the first method and path match wins. A middleware that
 * short-circuits answers the request itself.
 *
 * There is no listener: Workers own the server, so this application never
 * binds a port, serves no static files, and opens no socket itself. A
 * gateway the boot mounts is recorded here for the Durable Object class
 * `createAponiaDurableObject` builds; an upgrade that reaches this
 * application for a recorded gateway path answers `426`, because only the
 * Durable Object forwarder can complete it.
 */
export class CloudflareApplication {
  /** The name the boot gave this application, for logs and diagnostics. */
  readonly name: string;

  readonly #routes: CloudflareRoute[] = [];
  readonly #middleware: CompiledMiddlewareConfig[] = [];
  readonly #gateways = new Map<string, CloudflareGateway>();
  #store: Record<string, unknown> = {};
  #prefix = "";

  constructor(name: string) {
    this.name = name;
  }

  /** The gateways the boot mounted, by path. */
  get gateways(): ReadonlyMap<string, CloudflareGateway> {
    return this.#gateways;
  }

  /** Registers one compiled route, in mount order. */
  mountRoute(
    mount: MountedRoute,
    handler: PlatformRouteHandler,
    options: PlatformMountOptions,
  ): void {
    this.#store = options.store ?? {};
    this.#prefix = options.prefix ?? "";
    this.#routes.push({
      method: mount.route.method.toUpperCase(),
      pattern: mount.route.path,
      match: compileRouteMatcher(mount.route.path),
      handler,
    });
  }

  /** Mounts the module middleware chain, compiled once at boot. */
  mountMiddleware(
    configs: readonly ResolvedMiddlewareConfig[],
    options: PlatformMountOptions,
  ): void {
    this.#store = options.store ?? {};
    this.#prefix = options.prefix ?? "";
    this.#middleware.push(...compileMiddlewareConfigs(configs));
  }

  /** Records one WebSocket gateway, by its path, for the Durable Object. */
  mountGateway(plan: GatewayPlan, hooks: GatewayHooks): void {
    this.#gateways.set(plan.path, { plan, hooks });
  }

  /**
   * Answers one request through the mounted routes.
   *
   * `info.path` overrides the request URL's path when the caller states one,
   * `info.native` carries the Worker's `env`, and `info.ip` overrides the
   * peer address. A request no route owns answers `404`, the same answer the
   * other platforms give for an unmatched path. An upgrade for a recorded
   * gateway path answers `426`: the fetch host cannot open the socket, and
   * the Durable Object forwarder the worker wires is what completes it.
   *
   * @param request - The request to answer.
   * @param info - What the host knows that the request does not state.
   * @returns The response.
   */
  async fetch(request: Request, info?: HostRequestInfo): Promise<Response> {
    const pathname = info?.path ?? slicePathname(request.url);
    const ip = info?.ip;

    if (
      request.headers.get("upgrade")?.toLowerCase() === "websocket" &&
      this.#gateways.has(pathname)
    ) {
      return new Response(
        JSON.stringify({
          type: "about:blank",
          title: "Upgrade Required",
          status: 426,
          detail:
            "This gateway upgrades in a Durable Object; forward the upgrade to the Durable Object stub.",
          code: "WEBSOCKET_UPGRADE_REQUIRED",
        }),
        { status: 426, headers: { "content-type": "application/problem+json" } },
      );
    }

    if (this.#middleware.length > 0) {
      const stripped = stripRoutePrefix(pathname, this.#prefix) ?? pathname;
      const middlewareContext = new LazyCloudflareRouteContext({
        request,
        path: stripped,
        store: this.#store,
        native: info?.native,
        ip,
      });
      let routed: Response | undefined;
      const result = await runCompiledMiddlewareChain(
        this.#middleware,
        middlewareContext,
        stripped,
        request.method,
        async () => {
          routed = await this.#dispatchRoute(request, pathname, info, ip);
          return undefined;
        },
      );
      if (result instanceof Response) {
        return middlewareContext.hasMutatedSettings
          ? applySettings(result, middlewareContext.set)
          : result;
      }
      if (routed === undefined) {
        return notFound();
      }
      if (middlewareContext.hasMutatedSettings) {
        return applyMiddlewareHeaders(routed, middlewareContext.set.headers);
      }
      return routed;
    }

    return await this.#dispatchRoute(request, pathname, info, ip);
  }

  /** Answers one request through the route table, or `404` when none matches. */
  async #dispatchRoute(
    request: Request,
    pathname: string,
    info: HostRequestInfo | undefined,
    ip: string | undefined,
  ): Promise<Response> {
    const match = this.#match(request.method, pathname);
    if (match === undefined) {
      return notFound();
    }
    const { route, params } = match;
    const routeContext = new LazyCloudflareRouteContext({
      request,
      path: route.pattern,
      store: this.#store,
      native: info?.native,
      ip,
      params,
    });
    const response = await route.handler(routeContext as unknown as PlatformRouteContext);
    return routeContext.hasMutatedSettings ? applySettings(response, routeContext.set) : response;
  }

  /** Finds the first route the method and path match, in mount order. */
  #match(
    method: string,
    pathname: string,
  ):
    | {
        readonly route: CloudflareRoute;
        readonly params: Readonly<Record<string, string>>;
      }
    | undefined {
    const upper = method.toUpperCase();
    const candidates = [pathname];
    if (pathname.length > 1 && pathname.endsWith("/")) {
      candidates.push(pathname.slice(0, -1));
    }
    const found = this.#matchMethod(upper, candidates);
    if (found !== undefined) {
      return found;
    }
    // A HEAD request answers through a GET route when no HEAD route is
    // mounted, the same fallback the other platforms apply; an explicit
    // HEAD route wins because the exact-method pass runs first.
    if (upper === "HEAD") {
      return this.#matchMethod("GET", candidates);
    }
    return undefined;
  }

  /** Finds the first route one method and path match, in mount order. */
  #matchMethod(
    method: string,
    candidates: readonly string[],
  ):
    | {
        readonly route: CloudflareRoute;
        readonly params: Readonly<Record<string, string>>;
      }
    | undefined {
    for (const candidate of candidates) {
      for (const route of this.#routes) {
        if (route.method !== "ALL" && route.method !== method) {
          continue;
        }
        const params = route.match(candidate);
        if (params !== undefined) {
          return { route, params };
        }
      }
    }
    return undefined;
  }
}

/** The `404` answer for a request no route owns. */
function notFound(): Response {
  return new Response("404 Not Found", { status: 404 });
}

/**
 * Carries the headers a middleware wrote onto the response the route built.
 *
 * Only headers flow, and only where the route set none: a middleware status
 * never reaches the route's answer, and a header the route set itself keeps
 * the route's value, the way the Hono platform applies a middleware's mutated
 * settings to its own context ahead of the route's.
 */
function applyMiddlewareHeaders(
  response: Response,
  headers: Record<string, string | number | string[] | undefined>,
): Response {
  const entries = Object.entries(headers).filter(([, value]) => value !== undefined);
  if (entries.length === 0) {
    return response;
  }
  const next = new Headers(response.headers);
  for (const [name, value] of entries) {
    if (next.has(name)) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        next.append(name, String(item));
      }
      continue;
    }
    next.set(name, String(value));
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: next,
  });
}
