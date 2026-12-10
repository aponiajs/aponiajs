import {
  buildResponse,
  hasResponseHeaderEntries,
  readCookies,
  readHeaders,
  readQuery,
  statusCodeOf,
} from "@aponiajs/common";

const emptyFrozenParams: Record<string, string> = Object.freeze({});

/** What one route or middleware run builds its context from. */
export interface CloudflareRouteContextInit {
  /** The Web request the route answers. */
  readonly request: Request;
  /** The route pattern, or the request path for a middleware context. */
  readonly path: string;
  /** Application state, shared by every request. */
  readonly store: Record<string, unknown>;
  /** The Worker's bindings, when the handler threaded `env` through. */
  readonly native?: unknown;
  /** The peer address, when the host states one. */
  readonly ip?: string | undefined;
  /** The path parameters the matcher read, when the route has any. */
  readonly params?: Readonly<Record<string, string>> | undefined;
}

/**
 * The request context the Cloudflare platform hands the shared route handler.
 *
 * It mirrors the Deno platform's lazy context: query, headers, and cookies
 * are read only when the handler asks for them, `body` is a writable slot the
 * handler decodes into, and `set` accumulates the status and headers the
 * response is built with. The Worker's `env` arrives as `native`, so a
 * handler reads its bindings (KV, D1, R2, Durable Object namespaces) from
 * the context instead of `process.env`, which does not exist on Workers.
 * Workers state no peer address, so `@Ip()` is `undefined` unless the
 * caller states one.
 */
export class LazyCloudflareRouteContext {
  body: unknown = undefined;
  readonly request: Request;
  readonly path: string;
  readonly store: Record<string, unknown>;
  readonly native: unknown;
  readonly ip: string | undefined;

  readonly #hasParams: boolean;
  #url: URL | undefined;
  #query: Readonly<Record<string, string | string[]>> | undefined;
  #params: Record<string, string> | undefined;
  #headers: Readonly<Record<string, string>> | undefined;
  #cookie: Readonly<Record<string, { readonly value: string }>> | undefined;
  #set:
    | {
        status?: number | string;
        headers: Record<string, string | number | string[] | undefined>;
      }
    | undefined;

  constructor(init: CloudflareRouteContextInit) {
    this.request = init.request;
    this.path = init.path;
    this.store = init.store;
    this.native = init.native;
    this.ip = init.ip;
    this.#hasParams = init.params !== undefined;
    this.#params = init.params === undefined ? undefined : { ...init.params };
  }

  get hasMutatedSettings(): boolean {
    if (this.#set === undefined) {
      return false;
    }
    return this.#set.status !== undefined || hasResponseHeaderEntries(this.#set.headers);
  }

  get set(): {
    status?: number | string;
    headers: Record<string, string | number | string[] | undefined>;
  } {
    return (this.#set ??= { headers: {} });
  }

  get params(): Record<string, string> {
    if (this.#params === undefined) {
      this.#params = this.#hasParams ? {} : emptyFrozenParams;
    }
    return this.#params;
  }

  set params(value: Record<string, string>) {
    this.#params = value;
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

  get server():
    | { readonly requestIP?: () => { readonly address?: string } | undefined }
    | undefined {
    if (this.ip === undefined) {
      return undefined;
    }
    return { requestIP: () => ({ address: this.ip }) };
  }

  status = (status: number | string, body?: unknown): Response => {
    const s = this.set;
    s.status = status;
    return buildResponse(body, s, this.request.method);
  };
}

/**
 * Applies the status and headers a context accumulated onto a response.
 *
 * A handler that wrote settings expects them on the answer even when the
 * answer is a `Response` it built itself; the status a handler declared wins
 * only over a plain `200`, so a refusal keeps the status the framework gave
 * it. A `204`, `205`, or `304` answer carries no body.
 *
 * @param response - The response the route answered with.
 * @param set - The settings the context accumulated.
 * @returns The response carrying the settings.
 */
export function applySettings(
  response: Response,
  set: {
    readonly status?: number | string;
    readonly headers: Record<string, string | number | string[] | undefined>;
  },
): Response {
  const hasHeaders = hasResponseHeaderEntries(set.headers);
  if (!hasHeaders && set.status === undefined) {
    return response;
  }

  const headers = new Headers(response.headers);
  if (hasHeaders) {
    for (const [name, value] of Object.entries(set.headers)) {
      if (value === undefined) {
        continue;
      }
      if (Array.isArray(value)) {
        headers.delete(name);
        for (const item of value) {
          headers.append(name, String(item));
        }
        continue;
      }
      headers.set(name, String(value));
    }
  }

  const requested =
    typeof set.status === "number"
      ? set.status
      : typeof set.status === "string"
        ? statusCodeOf(set.status as never)
        : undefined;
  const status = requested !== undefined && response.status === 200 ? requested : response.status;
  const body = status === 204 || status === 205 || status === 304 ? null : response.body;
  return new Response(body, {
    status,
    statusText: response.statusText,
    headers,
  });
}
