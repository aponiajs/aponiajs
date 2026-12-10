import {
  buildResponse,
  compareRouteSpecificity,
  formatErrorForLog,
  HttpError,
  readCookies,
  readHeaders,
  readQuery,
  slicePathname,
  type CanActivate,
  type LoggerService,
  type MountedRoute,
  type PlatformRouteContext,
} from "@aponiajs/common";
import type { RouteExecutionRuntime } from "./route-handler.ts";
import { compileSinglePassInvoker, type GeneratedInvoker } from "./single-pass-pipeline.ts";

/** O(1) static route fast-dispatch table compiled at boot for eligible static routes. */
export interface StaticDispatchTable {
  /** Dispatches by O(1) method->path lookup; returns `undefined` on miss. */
  dispatch(request: Request): Response | Promise<Response> | undefined;
  /** Pre-built handlers keyed by path for `Bun.serve({ routes })` registration. */
  readonly bunRoutes: Readonly<
    Record<string, Response | ((request: Request) => Response | Promise<Response>)>
  >;
}

/**
 * Options controlling whether and how `compileStaticDispatchTable` builds the O(1) table.
 *
 * The table deliberately does not consult generated invokers (the
 * `AponiaInvokerArtifact` a boot adopts). Threading them in would mean
 * passing the mount-to-binding map into this table from both bootstraps and
 * wrapping each generated handler in a per-request `StaticDispatchRouteContext`
 * — the allocation this table exists to avoid. It would buy nothing for the
 * routes the table serves: eligibility (`isStaticEligibleRoute`) is exactly
 * the set whose generated binding is behaviorally identical to the direct
 * call — a zero-argument handler with no parameters, schema, interceptors,
 * filters, pipes, serializer, or view — so the table's direct call and the
 * generated binding answer the same request the same way. A route with a
 * generated invoker still runs that binding on the host-mounted handler
 * (under `singlePassPipeline`) or keeps it as `strictCodegen` coverage
 * (without the pipeline); the table only ever serves the routes where the
 * two paths cannot differ. The one observable difference is diagnostic:
 * the boot records such a route's source as `"generated"` while the table
 * may be what served the request. The extended table (parameter and schema
 * routes under `singlePassPipeline`) follows the same rule: its candidates
 * compile from the mount through `compileSinglePassInvoker` rather than
 * consulting the artifact, because the generated binding is a pre-compiled
 * equivalent of that same pipeline, and consulting it would add a second
 * lookup without changing the answer.
 */
export interface StaticDispatchCompileOptions {
  readonly enabled?: boolean | undefined;
  readonly hasNativePlugins?: boolean | undefined;
  readonly hasMiddleware?: boolean | undefined;
  readonly hasHttpPolicies?: boolean | undefined;
  readonly hasRequestHooks?: boolean | undefined;
  readonly hasVersioning?: boolean | undefined;
  readonly hasRequestContext?: boolean | undefined;
  readonly hasStaticAssets?: boolean | undefined;
  readonly globalPipesCount?: number | undefined;
  readonly logger?: LoggerService | undefined;
  readonly onError?: ((error: unknown, request: Request) => Response | undefined) | undefined;
  /**
   * Enables the extended table: routes with path parameters or schemas are
   * matched per route and answered through the single-pass pipeline, instead
   * of being excluded. Only set by a boot with the `singlePassPipeline`
   * option; without it the table keeps the original zero-arg eligibility.
   */
  readonly singlePass?: { readonly runtime: RouteExecutionRuntime } | undefined;
}

type StaticRouteFn = (request: Request) => Response | Promise<Response>;

const STATIC_FORBIDDEN_BODY = JSON.stringify({
  type: "about:blank",
  title: "Forbidden",
  status: 403,
  detail: "A guard refused this request.",
  code: "FORBIDDEN",
});

const STATIC_500_BODY = JSON.stringify({
  type: "about:blank",
  title: "Internal Server Error",
  status: 500,
  detail: "The request could not be completed.",
  code: "INTERNAL_SERVER_ERROR",
});

const PROBLEM_FORBIDDEN_INIT = {
  status: 403,
  headers: { "content-type": "application/problem+json" },
} as const;

const PROBLEM_500_INIT = {
  status: 500,
  headers: { "content-type": "application/problem+json" },
} as const;

function isZeroArgSyncEligibleGuard(guard: CanActivate): boolean {
  return (
    guard.canActivate.length === 0 &&
    !/\barguments\b/.test(Function.prototype.toString.call(guard.canActivate))
  );
}

function isStaticEligibleRoute(mount: MountedRoute): boolean {
  const { route } = mount;
  if (
    route.method === "ALL" ||
    route.path.includes(":") ||
    route.path.includes("*") ||
    mount.resolveInstance !== undefined ||
    mount.interceptors.length > 0 ||
    mount.filters.length > 0 ||
    mount.pipes.length > 0 ||
    route.sse === true ||
    route.view !== undefined ||
    route.serializer !== undefined ||
    route.schema !== undefined ||
    route.httpCode !== undefined ||
    route.responseHeaders !== undefined ||
    route.deprecation !== undefined
  ) {
    return false;
  }

  if (route.parameters.length > 0) {
    return false;
  }

  const handler = (mount.instance as Record<PropertyKey, unknown>)[route.propertyKey];
  if (typeof handler !== "function") {
    return false;
  }
  if ((route.declaredParameterCount ?? 0) > 0 || handler.length > 0) {
    return false;
  }

  for (let i = 0; i < mount.guards.length; i += 1) {
    if (!isZeroArgSyncEligibleGuard(mount.guards[i]!)) {
      return false;
    }
  }

  return true;
}

function isSinglePassEligibleRoute(mount: MountedRoute): boolean {
  if (mount.route.method === "ALL" || mount.resolveInstance !== undefined) {
    return false;
  }
  const handler = (mount.instance as Record<PropertyKey, unknown>)[mount.route.propertyKey];
  return typeof handler === "function";
}

/**
 * A matcher compiled from one route pattern, for the extended static table.
 *
 * Literal segments match exactly; `:name` captures one segment; `:name?`
 * captures one segment or nothing (the optional segment may sit anywhere, so
 * the match backtracks over it); a trailing `*` captures the rest of the path
 * under the parameter name `"*"`. The `*` name follows the Hono router's
 * wildcard key; whether H3 surfaces the same key is [claimed-but-unverified].
 * A `*` that is not the last segment still consumes the rest of the path.
 */
export interface RouteMatcher {
  /** The parameter names the pattern captures, in pattern order. */
  readonly paramNames: readonly string[];
  /**
   * Matches a pathname, returning the decoded parameters or `undefined`.
   *
   * @param pathname - The request pathname, without the query string.
   * @returns The captured parameters, or `undefined` when it does not match.
   */
  match(pathname: string): Readonly<Record<string, string>> | undefined;
}

/** Percent-decodes one path value, keeping the raw value when malformed. */
function decodePathSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Compiles one route pattern into a matcher.
 *
 * @param pattern - The route path, such as `/users/:id` or `/assets/*`.
 * @returns The matcher for the pattern.
 *
 * @internal
 */
export function compileRouteMatcher(pattern: string): RouteMatcher {
  const segments = Object.freeze(pattern.split("/").filter((part) => part.length > 0));
  const paramNames = Object.freeze(
    segments.flatMap((segment) => {
      if (segment === "*") {
        return ["*"];
      }
      if (segment.startsWith(":")) {
        return [segment.endsWith("?") ? segment.slice(1, -1) : segment.slice(1)];
      }
      return [];
    }),
  );

  const matchFrom = (
    patternIndex: number,
    partIndex: number,
    parts: readonly string[],
    params: Record<string, string>,
  ): boolean => {
    if (patternIndex === segments.length) {
      return partIndex === parts.length;
    }
    const segment = segments[patternIndex]!;
    if (segment === "*") {
      params["*"] = parts.slice(partIndex).map(decodePathSegment).join("/");
      return true;
    }
    if (segment.startsWith(":")) {
      const optional = segment.endsWith("?");
      const name = optional ? segment.slice(1, -1) : segment.slice(1);
      if (partIndex < parts.length) {
        params[name] = decodePathSegment(parts[partIndex]!);
        if (matchFrom(patternIndex + 1, partIndex + 1, parts, params)) {
          return true;
        }
        delete params[name];
      }
      return optional ? matchFrom(patternIndex + 1, partIndex, parts, params) : false;
    }
    if (partIndex < parts.length && parts[partIndex] === segment) {
      return matchFrom(patternIndex + 1, partIndex + 1, parts, params);
    }
    return false;
  };

  return Object.freeze({
    paramNames,
    match(pathname: string): Readonly<Record<string, string>> | undefined {
      const parts = pathname.split("/").filter((part) => part.length > 0);
      const params: Record<string, string> = {};
      return matchFrom(0, 0, parts, params) ? Object.freeze(params) : undefined;
    },
  });
}

/**
 * The request context a statically dispatched route reads.
 *
 * The hosts build the same shape lazily from their native request objects;
 * this one builds it from a raw `Request` and the parameters the route
 * matcher captured, so a param or schema route answered by the table reads
 * exactly what it would read through the host router. Query, headers, cookies,
 * and host are parsed on first access only, matching the hosts' lazy reads.
 * There is no peer address in a raw `Request`, so `ip` and `server` stay
 * undefined — a route that needs the peer address is not eligible for the
 * table while the boot cannot state one.
 */
class StaticDispatchRouteContext {
  body: unknown = undefined;
  readonly request: Request;
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly store: Record<string, unknown>;
  #url: URL | undefined;
  #query: Readonly<Record<string, string | string[]>> | undefined;
  #headers: Readonly<Record<string, string>> | undefined;
  #cookie: Readonly<Record<string, { readonly value: string }>> | undefined;
  #set:
    | {
        status?: number | string;
        headers: Record<string, string | number | string[] | undefined>;
      }
    | undefined;

  constructor(
    request: Request,
    path: string,
    params: Readonly<Record<string, string>>,
    store: Record<string, unknown>,
  ) {
    this.request = request;
    this.path = path;
    this.params = params;
    this.store = store;
  }

  get query(): Readonly<Record<string, string | string[]>> {
    return (this.#query ??= readQuery((this.#url ??= new URL(this.request.url))));
  }

  set query(value: Readonly<Record<string, string | string[]>>) {
    this.#query = value;
  }

  get headers(): Readonly<Record<string, string>> {
    return (this.#headers ??= readHeaders(this.request));
  }

  set headers(value: Readonly<Record<string, string>>) {
    this.#headers = value;
  }

  get cookie(): Readonly<Record<string, { readonly value: string }>> {
    return (this.#cookie ??= readCookies(this.request));
  }

  set cookie(value: Readonly<Record<string, { readonly value: string }>>) {
    this.#cookie = value;
  }

  get host(): string {
    return (this.#url ??= new URL(this.request.url)).host;
  }

  get set(): {
    status?: number | string;
    headers: Record<string, string | number | string[] | undefined>;
  } {
    return (this.#set ??= { headers: {} });
  }

  status = (status: number | string, body?: unknown): Response => {
    const set = this.set;
    set.status = status;
    return buildResponse(body, set, this.request.method);
  };
}

function answerStaticError(
  error: unknown,
  logger: LoggerService | undefined,
  onError: ((error: unknown, request: Request) => Response | undefined) | undefined,
  request: Request,
): Response {
  if (error instanceof HttpError) {
    return error.toResponse();
  }
  if (
    error !== null &&
    typeof error === "object" &&
    typeof (error as { readonly toResponse?: unknown }).toResponse === "function"
  ) {
    return (error as { toResponse(): Response }).toResponse();
  }
  if (onError !== undefined) {
    const handled = onError(error, request);
    if (handled !== undefined) {
      return handled;
    }
  }
  if (logger !== undefined) {
    try {
      logger.error(formatErrorForLog(error), "ExceptionsHandler");
    } catch {
      // A throwing logger must not mask the HTTP error response.
    }
  }
  return new Response(STATIC_500_BODY, PROBLEM_500_INIT);
}

function toFastResponse(value: unknown, method: string): Response {
  if (value instanceof Response) {
    return value;
  }
  if (value === undefined || value === null) {
    return new Response(null);
  }
  if (value instanceof Uint8Array || value instanceof ArrayBuffer || value instanceof Blob) {
    return new Response(value);
  }
  if (value instanceof ReadableStream) {
    // A bare stream is the body itself, not a JSON value: without this
    // branch `Response.json` below encodes it as `{}` on every platform.
    return new Response(method === "HEAD" ? null : value);
  }
  if (typeof value === "string") {
    return new Response(method === "HEAD" ? null : value, {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  if (method === "HEAD") {
    return new Response(null, { headers: { "content-type": "application/json; charset=utf-8" } });
  }
  return Response.json(value);
}

function compileSingleStaticHandler(
  mount: MountedRoute,
  logger: LoggerService | undefined,
  onError: ((error: unknown, request: Request) => Response | undefined) | undefined,
): StaticRouteFn {
  const { instance, guards, route } = mount;
  const handler = (instance as Record<PropertyKey, unknown>)[route.propertyKey] as () => unknown;
  const method = route.method;

  const invokeHandler = (request: Request): Response | Promise<Response> => {
    try {
      const value = handler.call(instance);
      if (
        value !== null &&
        (typeof value === "object" || typeof value === "function") &&
        typeof (value as Promise<unknown>).then === "function"
      ) {
        return (value as Promise<unknown>).then(
          (resolved) => toFastResponse(resolved, method),
          (error) => answerStaticError(error, logger, onError, request),
        );
      }
      return toFastResponse(value, method);
    } catch (error) {
      return answerStaticError(error, logger, onError, request);
    }
  };

  if (guards.length === 0) {
    return (request) => invokeHandler(request);
  }

  if (guards.length === 1) {
    const g0 = guards[0]!.canActivate as () => boolean | Promise<boolean>;
    const g0This = guards[0]!;
    return (request) => {
      try {
        const allowed = g0.call(g0This);
        if (typeof (allowed as Promise<boolean>)?.then === "function") {
          return (allowed as Promise<boolean>).then(
            (ok) =>
              ok
                ? invokeHandler(request)
                : new Response(STATIC_FORBIDDEN_BODY, PROBLEM_FORBIDDEN_INIT),
            (error) => answerStaticError(error, logger, onError, request),
          );
        }
        // Any falsy answer refuses: `false`, `undefined`, `null`, and `0`
        // are all a refusal. Only a truthy answer reaches the handler.
        if (!allowed) {
          return new Response(STATIC_FORBIDDEN_BODY, PROBLEM_FORBIDDEN_INIT);
        }
        return invokeHandler(request);
      } catch (error) {
        return answerStaticError(error, logger, onError, request);
      }
    };
  }

  return (request) => {
    const runFrom = (index: number): Response | Promise<Response> => {
      for (let i = index; i < guards.length; i += 1) {
        const guard = guards[i]!;
        const allowed = (guard.canActivate as () => boolean | Promise<boolean>)();
        if (typeof (allowed as Promise<boolean>)?.then === "function") {
          return (allowed as Promise<boolean>).then(
            (ok) =>
              ok ? runFrom(i + 1) : new Response(STATIC_FORBIDDEN_BODY, PROBLEM_FORBIDDEN_INIT),
            (error) => answerStaticError(error, logger, onError, request),
          );
        }
        // Any falsy answer refuses: `false`, `undefined`, `null`, and `0`
        // are all a refusal. Only a truthy answer reaches the handler.
        if (!allowed) {
          return new Response(STATIC_FORBIDDEN_BODY, PROBLEM_FORBIDDEN_INIT);
        }
      }
      return invokeHandler(request);
    };
    try {
      return runFrom(0);
    } catch (error) {
      return answerStaticError(error, logger, onError, request);
    }
  };
}

/**
 * Compiles an O(1) static route lookup table when the application has no
 * interfering middleware, native plugins, HTTP policies, or request hooks.
 *
 * The table has two tiers. The first answers zero-arg routes with no params,
 * pipes, schema, or request context by exact method-plus-path lookup, exactly
 * as before. The second — only when the boot passes `singlePass` — matches
 * routes with path parameters or schemas through one matcher compiled per
 * route and answers them through the single-pass pipeline, so a param or
 * validated route no longer falls through to the host router. Candidates are
 * tried most-specific first, using the same specificity order the boot mounts
 * routes in, and an exact match always wins over a parameter match. A route
 * with `ALL` as its method or a request-scoped controller is in neither tier:
 * the host router still answers those.
 *
 * @internal
 */
export function compileStaticDispatchTable(
  routes: readonly MountedRoute[],
  options: StaticDispatchCompileOptions,
): StaticDispatchTable | undefined {
  if (
    options.enabled === false ||
    options.hasNativePlugins === true ||
    options.hasMiddleware === true ||
    options.hasHttpPolicies === true ||
    options.hasRequestHooks === true ||
    options.hasVersioning === true ||
    options.hasRequestContext === true ||
    options.hasStaticAssets === true ||
    (options.globalPipesCount ?? 0) > 0
  ) {
    return undefined;
  }

  const byMethod = new Map<string, Map<string, StaticRouteFn>>();
  const methodPaths = new Map<string, Map<string, StaticRouteFn>>();
  const totalRoutesOnPath = new Map<string, number>();

  for (let i = 0; i < routes.length; i += 1) {
    const p = routes[i]!.route.path;
    totalRoutesOnPath.set(p, (totalRoutesOnPath.get(p) ?? 0) + 1);
  }

  for (let i = 0; i < routes.length; i += 1) {
    const mount = routes[i]!;
    if (!isStaticEligibleRoute(mount)) {
      continue;
    }
    const method = mount.route.method.toUpperCase();
    const path = mount.route.path;
    const fn = compileSingleStaticHandler(mount, options.logger, options.onError);

    let map = byMethod.get(method);
    if (map === undefined) {
      map = new Map<string, StaticRouteFn>();
      byMethod.set(method, map);
    }
    map.set(path, fn);

    let perPath = methodPaths.get(path);
    if (perPath === undefined) {
      perPath = new Map<string, StaticRouteFn>();
      methodPaths.set(path, perPath);
    }
    perPath.set(method, fn);
  }

  interface ParamCandidate {
    readonly mount: MountedRoute;
    readonly matcher: RouteMatcher;
    readonly invoker: GeneratedInvoker;
  }
  const paramByMethod = new Map<string, readonly ParamCandidate[]>();
  const singlePassRuntime = options.singlePass?.runtime;
  if (singlePassRuntime !== undefined) {
    const runtime = singlePassRuntime;
    const candidates: ParamCandidate[] = [];
    for (let i = 0; i < routes.length; i += 1) {
      const mount = routes[i]!;
      if (isStaticEligibleRoute(mount) || !isSinglePassEligibleRoute(mount)) {
        continue;
      }
      candidates.push(
        Object.freeze({
          mount,
          matcher: compileRouteMatcher(mount.route.path),
          invoker: compileSinglePassInvoker(mount, runtime),
        }),
      );
    }
    // Most specific first, so `/users/new` answers before `/users/:id` when
    // both patterns could match — the same order the boot mounts routes in.
    candidates.sort((left, right) => compareRouteSpecificity(left.mount, right.mount));
    for (const candidate of candidates) {
      const method = candidate.mount.route.method.toUpperCase();
      const existing = paramByMethod.get(method);
      paramByMethod.set(method, existing === undefined ? [candidate] : [...existing, candidate]);
    }
  }

  if (byMethod.size === 0 && paramByMethod.size === 0) {
    return undefined;
  }

  const getMap = byMethod.get("GET");
  const bunRoutes: Record<string, StaticRouteFn> = {};
  for (const [path, methods] of methodPaths) {
    if (methods.size === 1 && methods.has("GET") && totalRoutesOnPath.get(path) === 1) {
      const getFn = methods.get("GET")!;
      bunRoutes[path] = (request: Request) =>
        request.method === "GET" ? getFn(request) : new Response(null, { status: 404 });
    }
  }

  const tryParamCandidates = (
    request: Request,
    pathname: string,
  ): Response | Promise<Response> | undefined => {
    const candidates = paramByMethod.get(request.method);
    if (candidates === undefined) {
      return undefined;
    }
    for (const candidate of candidates) {
      const params = candidate.matcher.match(pathname);
      if (params === undefined) {
        continue;
      }
      const context = new StaticDispatchRouteContext(
        request,
        candidate.mount.route.path,
        params,
        singlePassRuntime!.store,
      );
      return candidate.invoker(context as unknown as PlatformRouteContext);
    }
    return undefined;
  };

  return Object.freeze({
    dispatch(request: Request): Response | Promise<Response> | undefined {
      const method = request.method;
      const pathname = slicePathname(request.url);
      const map = method === "GET" ? getMap : byMethod.get(method);
      if (map !== undefined) {
        const fn = map.get(pathname);
        if (fn !== undefined) {
          return fn(request);
        }
        if (pathname.length > 1 && pathname.charCodeAt(pathname.length - 1) === 47) {
          const trimmed = map.get(pathname.slice(0, -1));
          if (trimmed !== undefined) {
            return trimmed(request);
          }
        }
      }
      const matched = tryParamCandidates(request, pathname);
      if (matched !== undefined) {
        return matched;
      }
      if (pathname.length > 1 && pathname.charCodeAt(pathname.length - 1) === 47) {
        return tryParamCandidates(request, pathname.slice(0, -1));
      }
      return undefined;
    },
    bunRoutes: Object.freeze(bunRoutes),
  });
}
