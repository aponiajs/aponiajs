import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { RawData, WebSocket, WebSocketServer } from "ws";
import type {
  GatewayHooks,
  GatewayPlan,
  GatewayServerOptions,
  GatewaySocket,
} from "@aponiajs/common";
import { upgradeMessageToRequest } from "./request-conversion.ts";

/** The `ws` module shape this host loads, as the loader states it. */
export type WsModule = typeof import("ws");

/** The loader a case can replace to state an absent `ws` peer. */
export type WsLoader = () => Promise<WsModule>;

/**
 * Loads the `ws` peer, or states that this runtime has none.
 *
 * The loader is a parameter so a case can exercise the absent path without a
 * runtime that cannot load the module. `ws` is an optional peer: an
 * application that mounts no gateway never loads it.
 */
export async function loadWs(loader: WsLoader = () => import("ws")): Promise<WsModule | undefined> {
  try {
    return await loader();
  } catch {
    return undefined;
  }
}

/** How often the sweep checks pings and idle sockets, in milliseconds. */
const SWEEP_INTERVAL_MS = 30_000;

/** One live socket and the liveness the sweep reads. */
interface SocketState {
  /** The last message or pong the socket sent, in milliseconds. */
  lastActivity: number;
  /** Whether the socket answered the last ping. */
  isAlive: boolean;
}

/**
 * The WebSocket runtime one listener owns.
 *
 * It wraps a `ws` server in `noServer` mode: the Node listener hands it the
 * `upgrade` events, it decides the upgrade, and it wires the gateway hooks to
 * the socket. The upgrade decision runs before the socket opens — the origin
 * allowlist first, then the gateway's handshake guards through
 * `hooks.handshake` — so a refused client receives an HTTP refusal, never an
 * opened socket. A host that cannot run the handshake lets the guards run when
 * the socket opens instead, which is the behavior the other platforms keep.
 *
 * Ping and idle policy run on one sweep: a socket that misses a pong is
 * terminated, and a socket idle longer than the configured window is closed
 * with `1008`. `ws` enforces `maxPayloadLength` itself when the server is
 * created; the dispatcher still checks the gateway's own limit per message.
 */
export class NodeWebSocketRuntime {
  readonly #server: WebSocketServer;
  readonly #options: GatewayServerOptions;
  readonly #sockets = new Map<WebSocket, SocketState>();
  readonly #topics = new Map<string, Set<WebSocket>>();
  readonly #sweepIntervalMs: number;
  #timer: ReturnType<typeof setInterval> | undefined;

  /**
   * @param wsModule - The loaded `ws` peer.
   * @param options - The gateway ping, idle, and payload policy.
   * @param sweepIntervalMs - How often the sweep runs. The listener uses the
   * default; a case passes a short interval so the sweep is observable
   * without waiting out the production cadence.
   */
  constructor(
    wsModule: WsModule,
    options: GatewayServerOptions,
    sweepIntervalMs: number = SWEEP_INTERVAL_MS,
  ) {
    this.#options = options;
    this.#sweepIntervalMs = sweepIntervalMs;
    this.#server = new wsModule.WebSocketServer({
      noServer: true,
      ...(options.maxPayloadLength === undefined ? {} : { maxPayload: options.maxPayloadLength }),
    });
  }

  /**
   * Decides one upgrade and, when it is admitted, opens the socket.
   *
   * A gateway the listener does not mount, a refused origin, or a refused
   * handshake answers with an HTTP status on the socket and destroys it; an
   * admitted upgrade completes through `ws` and the gateway hooks run on the
   * socket that results.
   *
   * @param message - The incoming Node request.
   * @param socket - The upgrade socket.
   * @param head - The bytes already read from the socket.
   * @param gateways - The gateways the application mounted, by path.
   */
  upgrade(
    message: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    gateways: ReadonlyMap<string, { readonly plan: GatewayPlan; readonly hooks: GatewayHooks }>,
  ): void {
    socket.on("error", () => undefined);
    const pathname = pathnameOf(message);
    const gateway = gateways.get(pathname);
    if (gateway === undefined) {
      writeHttpRefusal(socket, 404);
      return;
    }
    const request = upgradeMessageToRequest(message);
    const refusal = refuseOrigin(request, gateway.plan);
    if (refusal !== undefined) {
      writeHttpRefusal(socket, refusal.status);
      return;
    }
    void this.#upgradeAdmitted(message, socket, head, gateway, request);
  }

  /** Starts the ping and idle sweep, when either policy is configured. */
  startSweep(): void {
    if (this.#options.sendPings !== true && this.#options.idleTimeoutSeconds === undefined) {
      return;
    }
    this.#timer = setInterval(() => this.#sweep(), this.#sweepIntervalMs);
    this.#timer.unref();
  }

  /** Closes every socket and stops the sweep. */
  close(force: boolean): void {
    if (this.#timer !== undefined) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
    for (const socket of this.#sockets.keys()) {
      if (force) {
        socket.terminate();
      } else {
        socket.close(1000, "Server shutting down");
      }
    }
    if (!force) {
      // A graceful close sends the close frame and waits for the client to
      // answer it; a client that never answers must not hold shutdown open, so
      // the stragglers are terminated after a short grace window.
      const grace = setTimeout(() => {
        for (const socket of this.#sockets.keys()) {
          socket.terminate();
        }
      }, 1000);
      grace.unref();
    }
    this.#server.close();
  }

  async #upgradeAdmitted(
    message: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    gateway: { readonly plan: GatewayPlan; readonly hooks: GatewayHooks },
    request: Request,
  ): Promise<void> {
    // The optional call runs the handshake only when the gateway declares
    // one; a throwing handshake is a refusal, as if a guard had denied it.
    let refusal: Response | undefined;
    try {
      refusal = await gateway.hooks.handshake?.(request);
    } catch {
      refusal = new Response("Forbidden", { status: 403 });
    }
    if (refusal !== undefined) {
      await writeResponseRefusal(socket, refusal);
      return;
    }
    this.#server.handleUpgrade(message, socket, head, (native) => {
      this.#wire(native, gateway, request);
    });
  }

  #wire(
    native: WebSocket,
    gateway: { readonly plan: GatewayPlan; readonly hooks: GatewayHooks },
    request: Request,
  ): void {
    const socket = this.#toGatewaySocket(native, request);
    this.#sockets.set(native, { lastActivity: Date.now(), isAlive: true });
    native.on("message", (data) => {
      const state = this.#sockets.get(native);
      if (state !== undefined) {
        state.lastActivity = Date.now();
      }
      void Promise.resolve(gateway.hooks.message(socket, messageText(data))).catch(() => undefined);
    });
    native.on("pong", () => {
      const state = this.#sockets.get(native);
      if (state !== undefined) {
        state.lastActivity = Date.now();
        state.isAlive = true;
      }
    });
    native.on("close", () => {
      this.#forget(native);
      void Promise.resolve(gateway.hooks.close(socket)).catch(() => undefined);
    });
    native.on("error", () => undefined);
    void Promise.resolve(gateway.hooks.open(socket)).catch(() => undefined);
  }

  #toGatewaySocket(native: WebSocket, request: Request): GatewaySocket {
    return {
      request,
      emit: (event, data) => {
        native.send(JSON.stringify({ event, data }));
      },
      send: (data) => {
        native.send(data);
      },
      close: (code, reason) => {
        native.close(code, reason);
      },
      subscribe: (topic) => {
        let members = this.#topics.get(topic);
        if (members === undefined) {
          members = new Set<WebSocket>();
          this.#topics.set(topic, members);
        }
        members.add(native);
      },
      publish: (topic, data) => {
        for (const member of this.#topics.get(topic) ?? []) {
          member.send(data);
        }
      },
    };
  }

  #forget(native: WebSocket): void {
    this.#sockets.delete(native);
    for (const members of this.#topics.values()) {
      members.delete(native);
    }
  }

  #sweep(): void {
    const now = Date.now();
    const idleMs =
      this.#options.idleTimeoutSeconds === undefined
        ? undefined
        : this.#options.idleTimeoutSeconds * 1000;
    for (const [socket, state] of this.#sockets) {
      if (this.#options.sendPings === true) {
        if (!state.isAlive) {
          socket.terminate();
          continue;
        }
        state.isAlive = false;
        socket.ping();
      }
      if (idleMs !== undefined && now - state.lastActivity > idleMs) {
        socket.close(1008, "Idle timeout");
      }
    }
  }
}

/** Reads the origin allowlist refusal for one upgrade, if any. */
function refuseOrigin(request: Request, plan: GatewayPlan): Response | undefined {
  if (plan.origins === undefined) {
    return undefined;
  }
  const origin = request.headers.get("origin");
  if (origin === null || !plan.origins.includes(origin)) {
    return new Response("Forbidden", { status: 403 });
  }
  return undefined;
}

/** Writes a bare HTTP status line and destroys the upgrade socket. */
function writeHttpRefusal(socket: Duplex, status: number): void {
  const reason = status === 403 ? "Forbidden" : status === 404 ? "Not Found" : "";
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

/** Writes a handshake refusal response and destroys the upgrade socket. */
async function writeResponseRefusal(socket: Duplex, refusal: Response): Promise<void> {
  const body = await refusal.text();
  const headers = new Headers(refusal.headers);
  headers.set("content-length", String(new TextEncoder().encode(body).byteLength));
  headers.set("connection", "close");
  const lines: string[] = [`HTTP/1.1 ${refusal.status} ${refusal.statusText}`];
  for (const [name, value] of headers) {
    lines.push(`${name}: ${value}`);
  }
  socket.write(`${lines.join("\r\n")}\r\n\r\n${body}`);
  socket.destroy();
}

/** Reads the request path from the upgrade's raw URL. */
function pathnameOf(message: IncomingMessage): string {
  const raw = message.url ?? "/";
  const query = raw.indexOf("?");
  return query < 0 ? raw : raw.slice(0, query);
}

/** Reads one `ws` message as the text the envelope parser expects. */
export function messageText(data: RawData | string): string {
  if (typeof data === "string") {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString("utf8");
  }
  if (Buffer.isBuffer(data)) {
    return data.toString("utf8");
  }
  return Buffer.from(data).toString("utf8");
}
