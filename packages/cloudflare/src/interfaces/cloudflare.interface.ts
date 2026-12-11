import type { HostRequestInfo } from "@aponiajs/common";

/**
 * The bindings a Worker passes to its `fetch` handler, as the application
 * sees them.
 *
 * Bindings (KV, D1, R2, Durable Object namespaces, secrets, vars) arrive as
 * properties of `env`; the shape is the worker's own, so this type stays an
 * open record rather than a closed list. The handler threads `env` through
 * as the request context's `native` value on the Cloudflare host.
 */
export type CloudflareEnv = Record<string, unknown>;

/** The execution context a Worker passes to its `fetch` handler. */
export interface CloudflareExecutionContext {
  /**
   * Keeps work alive after the response, for example a log flush or a
   * queue write that must not block the answer.
   */
  readonly waitUntil?: ((work: Promise<unknown>) => void) | undefined;
  /** Lets the Worker answer the request with the default handler instead. */
  readonly passThroughOnException?: (() => void) | undefined;
}

/** A Workers `fetch` handler: one `Request`, one `Response`. */
export type CloudflareFetchHandler = (
  request: Request,
  env: CloudflareEnv,
  ctx: CloudflareExecutionContext,
) => Promise<Response>;

/** The application surface a Workers handler answers through. */
export interface CloudflareApplicationLike {
  /** Answers one request through the application's router. */
  handle(request: Request, info?: HostRequestInfo): Response | Promise<Response>;
}

/** Options for the Workers handler. */
export interface CloudflareHandlerOptions {
  /**
   * Forwards a WebSocket upgrade to the Durable Object that owns the
   * gateway, for example
   * `(request, env) => env.CHAT_ROOM.get(id).fetch(request)`.
   * When omitted, an upgrade for a recorded gateway path answers `426`,
   * naming the missing forwarder, instead of opening a socket the fetch
   * host cannot serve.
   */
  readonly forwardUpgrade?:
    | ((request: Request, env: CloudflareEnv) => Response | Promise<Response>)
    | undefined;
}

/** The `WebSocketPair` shape the Durable Object upgrades with. */
export interface WebSocketPairLike {
  /** The client side, returned to the caller in the `101` response. */
  readonly 0: WebSocket;
  /** The server side, accepted by the Durable Object state. */
  readonly 1: WebSocket;
}

/** The Durable Object state surface the gateway class uses. */
export interface DurableObjectStateLike {
  /** Attaches a server socket to this object so its messages arrive here. */
  acceptWebSocket(webSocket: WebSocket, tags?: readonly string[]): void;
}

/** A Durable Object stub, as a Worker holds it. */
export interface DurableObjectStubLike {
  /** Forwards a request to the object. */
  fetch(request: Request): Promise<Response>;
}

/** Options for the Durable Object gateway class. */
export interface DurableObjectGatewayOptions {
  /**
   * Creates the `WebSocketPair` an upgrade answers with. Defaults to the
   * `WebSocketPair` global, which exists on `workerd` and not elsewhere;
   * a case passes a fake pair to prove the wiring without the runtime.
   */
  readonly createPair?: (() => WebSocketPairLike) | undefined;
  /**
   * Builds the `101` response that carries the client socket. Defaults to
   * the `workerd` construction, `new Response(null, { status: 101,
   * webSocket: client })`; a case passes a construction its runtime can
   * express, because the `Response` constructor elsewhere rejects `101`.
   */
  readonly createUpgradeResponse?: ((client: WebSocket) => Response) | undefined;
}
