import { ClientRouteError } from "../errors/client.exception.ts";
import type { ClientResult } from "../interfaces/treaty.interface.ts";
import type { RouteMapArtifact, RouteMapRoute } from "../route-map.ts";

/**
 * The least a fetch implementation has to be for the client to call it: the
 * global `fetch`, or a test's `application.handle` wrapper. Bun's own `fetch`
 * carries extra members such as `preconnect`, so the option is this structural
 * shape rather than `typeof fetch` — a caller must not have to implement the
 * whole global to answer through a booted application.
 */
export type ClientFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** What the transport needs beside the map and the base URL. */
export interface FetchTransportOptions {
  /** The application's global prefix, prepended to every request path. */
  readonly prefix?: string;
  /** The fetch implementation. Defaults to the global `fetch`. */
  readonly fetch?: ClientFetch;
  /** Headers sent with every request. */
  readonly headers?: Record<string, string>;
}

type PathPart =
  | { readonly kind: "segment"; readonly value: string }
  | { readonly kind: "params"; readonly value: Readonly<Record<string, string | number>> };

const httpMethods = new Set(["get", "post", "put", "patch", "delete", "head", "options", "all"]);

/**
 * Builds the treaty proxy for one route map.
 *
 * Navigation is lazy: a property read appends a static segment, a call appends
 * a parameter object, and a method read resolves the accumulated parts against
 * the map's routes. Resolution is a linear scan, which is the right shape for
 * a client — route tables are small, and a scan keeps the static and parameter
 * segments unambiguous: a static part never matches a `:param` template
 * segment, so `/users/audit` and `/users/:id` never collide.
 *
 * A method read for a route the map does not have returns a function that
 * throws `ClientRouteError` when called, rather than `undefined`: the type
 * system prevents the access for a TypeScript caller, and a JavaScript caller
 * gets the route and the rebuild named instead of a `not a function` crash.
 */
export function createFetchTreaty(
  map: RouteMapArtifact,
  baseUrl: string,
  options: FetchTransportOptions = {},
): unknown {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const root = makeNode([]);
  return root;

  function makeNode(parts: readonly PathPart[]): unknown {
    const target = (): unknown => undefined;
    return new Proxy(target, {
      get(_target, property, _receiver) {
        if (typeof property === "symbol" || property === "then") {
          return undefined;
        }
        if (httpMethods.has(property)) {
          const resolved = resolveRoute(parts, property);
          if (resolved === undefined) {
            return () => {
              throw new ClientRouteError(property.toUpperCase(), describeParts(parts));
            };
          }
          return makeMethodFn(resolved);
        }
        return makeNode([...parts, { kind: "segment", value: property }]);
      },
      apply(_target, _thisArg, args) {
        if (!hasParamChild(parts)) {
          throw new Error(
            `No path parameter follows ${describeParts(parts)} in the route map. ` +
              `A node is only callable where the next segment is a ":param" segment.`,
          );
        }
        const [params] = args as [Readonly<Record<string, string | number>> | undefined];
        return makeNode([...parts, { kind: "params", value: params ?? {} }]);
      },
    });
  }

  function hasParamChild(parts: readonly PathPart[]): boolean {
    return map.routes.some((route) => {
      const segments = splitPath(route.path);
      if (segments.length !== parts.length + 1 || !segments[parts.length]!.startsWith(":")) {
        return false;
      }
      return matchesPrefix(segments, parts);
    });
  }

  function matchesPrefix(segments: readonly string[], parts: readonly PathPart[]): boolean {
    for (let index = 0; index < parts.length; index += 1) {
      const segment = segments[index]!;
      const part = parts[index]!;
      if (segment.startsWith(":")) {
        if (part.kind !== "params") {
          return false;
        }
      } else if (part.kind !== "segment" || part.value !== segment) {
        return false;
      }
    }
    return true;
  }

  function resolveRoute(
    parts: readonly PathPart[],
    method: string,
  ):
    | { readonly route: RouteMapRoute; readonly params: Readonly<Record<string, string>> }
    | undefined {
    for (const route of map.routes) {
      if (route.method.toLowerCase() !== method) {
        continue;
      }
      const segments = splitPath(route.path);
      if (segments.length !== parts.length) {
        continue;
      }
      const params: Record<string, string> = {};
      let matched = true;
      for (let index = 0; index < segments.length; index += 1) {
        const segment = segments[index]!;
        const part = parts[index]!;
        if (segment.startsWith(":")) {
          if (part.kind !== "params") {
            matched = false;
            break;
          }
          const value = part.value[segment.slice(1)];
          if (value === undefined) {
            matched = false;
            break;
          }
          params[segment.slice(1)] = String(value);
        } else if (part.kind !== "segment" || part.value !== segment) {
          matched = false;
          break;
        }
      }
      if (matched) {
        return { route, params: Object.freeze(params) };
      }
    }
    return undefined;
  }

  function makeMethodFn(resolved: {
    readonly route: RouteMapRoute;
    readonly params: Readonly<Record<string, string>>;
  }): (...args: readonly unknown[]) => Promise<ClientResult<unknown>> {
    const { route, params } = resolved;
    return async (...args: readonly unknown[]) => {
      const hasBody = route.body !== undefined;
      const body = hasBody ? args[0] : undefined;
      const callOptions = (hasBody ? args[1] : args[0]) as
        | {
            readonly query?: Readonly<Record<string, unknown>>;
            readonly headers?: Readonly<Record<string, string>>;
          }
        | undefined;
      const url = buildUrl(baseUrl, options.prefix, route.path, params, callOptions?.query);
      const headers = new Headers(options.headers);
      for (const [name, value] of Object.entries(callOptions?.headers ?? {})) {
        headers.set(name, value);
      }
      let bodyText: string | undefined;
      if (hasBody) {
        headers.set("Content-Type", "application/json");
        bodyText = JSON.stringify(body);
      }
      const response = await fetchImpl(url, {
        method: route.method,
        headers,
        body: bodyText,
      });
      const text = await response.text();
      const parsed = parseBody(text, response.headers.get("Content-Type") ?? "");
      const ok = response.status >= 200 && response.status < 300;
      return {
        status: response.status,
        data: ok ? parsed : null,
        error: ok ? null : parsed,
        headers: response.headers,
      };
    };
  }
}

function splitPath(path: string): readonly string[] {
  return path.split("/").filter((part) => part.length > 0);
}

function describeParts(parts: readonly PathPart[]): string {
  const rendered = parts.map((part) => (part.kind === "segment" ? part.value : ":param"));
  return `/${rendered.join("/")}`;
}

/**
 * Strips trailing slashes with a linear scan from the end, never a regular
 * expression: `/\/+$/` backtracks quadratically on a base URL with a long
 * slash run followed by other characters, because the engine retries every
 * start position of the run. The scan below reads each character once and
 * strips exactly the same suffix the expression stripped.
 */
function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return value.slice(0, end);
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

function buildUrl(
  baseUrl: string,
  prefix: string | undefined,
  path: string,
  params: Readonly<Record<string, string>>,
  query: Readonly<Record<string, unknown>> | undefined,
): string {
  const substituted = path
    .split("/")
    .map((segment) =>
      segment.startsWith(":") ? encodeURIComponent(params[segment.slice(1)] ?? "") : segment,
    )
    .join("/");
  const base = stripTrailingSlashes(baseUrl);
  const url = `${base}${normalizePrefix(prefix)}${substituted}`;
  const search = buildQuery(query);
  return search === "" ? url : `${url}?${search}`;
}

/**
 * Serializes a query object: primitives as themselves, arrays by repeating
 * the key, nested values as JSON. The framework's own query parsing reads the
 * same shapes back, so a round trip through the URL preserves the value.
 */
function buildQuery(query: Readonly<Record<string, unknown>> | undefined): string {
  if (query === undefined) {
    return "";
  }
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        search.append(key, serializeQueryValue(item));
      }
    } else {
      search.append(key, serializeQueryValue(value));
    }
  }
  return search.toString();
}

function serializeQueryValue(value: unknown): string {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value) ?? "";
}

/** Parses a response body as JSON when it claims to be, and as text otherwise. */
function parseBody(text: string, contentType: string): unknown {
  if (text.length === 0) {
    return null;
  }
  if (!contentType.includes("application/json")) {
    return text;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
