/**
 * The Deno runtime surface this platform touches, stated structurally so the
 * package compiles and tests on runtimes where the `Deno` global does not
 * exist. Deno itself satisfies these shapes; the host reads the global at
 * runtime and refuses to listen when it is absent instead of failing on an
 * import the bundler cannot resolve.
 */

/** The connection information `Deno.serve` hands its handler. */
export interface DenoServeHandlerInfo {
  /** The peer address of the connection. */
  readonly remoteAddr: DenoNetAddr;
}

/** A network address, as `Deno.serve` states it. */
export interface DenoNetAddr {
  /** The transport, `"tcp"` for a TCP connection. */
  readonly transport: "tcp" | "udp" | "unix";
  /** The peer hostname or IP address. */
  readonly hostname: string;
  /** The peer port. */
  readonly port: number;
}

/** The server `Deno.serve` returns. */
export interface DenoHttpServer {
  /** The address the server bound. */
  readonly addr: DenoNetAddr;
  /** Resolves when the server has shut down. */
  readonly finished: Promise<void>;
  /** Stops accepting connections and waits for the server to close. */
  shutdown(): Promise<void>;
}

/** The options `Deno.serve` accepts for one listener. */
export interface DenoServeOptions {
  /** The port to bind, or `0` for one the runtime picks. */
  readonly port: number;
  /** The handler that answers each request. */
  readonly handler: (request: Request, info: DenoServeHandlerInfo) => Response | Promise<Response>;
}

/** The `Deno.serve` function, as this platform calls it. */
export type DenoServeFunction = (options: DenoServeOptions) => DenoHttpServer;

/** The result of `Deno.upgradeWebSocket`. */
export interface DenoUpgradeWebSocketResult {
  /** The server side of the upgraded socket. */
  readonly socket: WebSocket;
  /** The `101 Switching Protocols` response to return. */
  readonly response: Response;
}

/** The `Deno.upgradeWebSocket` function, as this platform calls it. */
export type DenoUpgradeWebSocketFunction = (
  request: Request,
  options?: { readonly protocol?: string; readonly idleTimeout?: number },
) => DenoUpgradeWebSocketResult;

/** The `Deno` global surface this platform reads. */
export interface DenoRuntime {
  /** Starts an HTTP server. */
  readonly serve: DenoServeFunction;
  /** Upgrades a request to a WebSocket. */
  readonly upgradeWebSocket: DenoUpgradeWebSocketFunction;
}

/** Reads the `Deno` global when the runtime provides one. */
export function readDenoRuntime(): DenoRuntime | undefined {
  const runtime = (globalThis as { readonly Deno?: DenoRuntime | undefined }).Deno;
  if (runtime === undefined) {
    return undefined;
  }
  if (typeof runtime.serve !== "function" || typeof runtime.upgradeWebSocket !== "function") {
    return undefined;
  }
  return runtime;
}
