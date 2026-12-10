import type { GatewayHooks, GatewayPlan, GatewaySocket } from "@aponiajs/common";
import { slicePathname } from "@aponiajs/common";
import type {
  DurableObjectGatewayOptions,
  DurableObjectStateLike,
  WebSocketPairLike,
} from "../interfaces/cloudflare.interface.ts";

/** One gateway the boot recorded, with the hooks that run it. */
export interface DurableObjectGateway {
  /** The gateway's compiled plan. */
  readonly plan: GatewayPlan;
  /** The hooks the dispatcher built for the plan. */
  readonly hooks: GatewayHooks;
}

/** The class shape a Durable Object binding expects. */
export interface DurableObjectClass {
  new (state: DurableObjectStateLike): {
    readonly fetch: (request: Request) => Promise<Response>;
    readonly webSocketMessage?: (
      webSocket: WebSocket,
      message: string | ArrayBuffer,
    ) => Promise<void> | void;
    readonly webSocketClose?: (
      webSocket: WebSocket,
      code: number,
      reason: string,
      wasClean: boolean,
    ) => Promise<void> | void;
    readonly webSocketError?: (webSocket: WebSocket, error: unknown) => Promise<void> | void;
  };
}

/**
 * Builds the Durable Object class that serves one WebSocket gateway.
 *
 * Workers cannot upgrade a socket on the fetch handler: the upgrade must
 * happen inside a Durable Object, which owns the socket across hibernation.
 * The worker forwards upgrade requests to the stub for the object, and the
 * object runs the gateway's handshake guards before the socket opens, so a
 * refused client receives an HTTP refusal, never an opened socket. The
 * handshake verdict is memoized by the upgrade request, so `open()` does not
 * evaluate the same guards a second time.
 *
 * One class serves one gateway path: the runtime hands `webSocketMessage`
 * the socket without its request, so a class that served several paths could
 * not tell which gateway a resumed socket belongs to. An application with
 * several gateways builds one class per path, each behind its own binding.
 *
 * A Durable Object hibernates between messages: the runtime may evict the
 * instance from memory and rebuild it for the next message. A socket the
 * rebuilt instance has never seen re-runs `open()` — guards and
 * `handleConnection` run again for the resumed socket — because the
 * dispatcher's admission is keyed by the socket object the first instance
 * held. Gateway connection handlers must be idempotent across that resume.
 * `maxPayloadLength` is enforced per message by the shared dispatcher;
 * idle-timeout and ping policy have no sweep here, because no timer runs
 * while the object hibernates.
 *
 * ```ts
 * const application = await AponiaFactory.create(AppModule, { logger: false });
 * export const ChatRoom = createAponiaDurableObject(
 *   application.getHttpAdapter().gateways,
 *   "/ws",
 * );
 * export default defineCloudflareWorker(application, {
 *   forwardUpgrade: (request, env) =>
 *     env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName("chat")).fetch(request),
 * });
 * ```
 *
 * @param gateways - The gateways the boot recorded, by path.
 * @param path - The one gateway path this class serves.
 * @param options - The pair and `101` response constructions, when the
 * caller must supply them instead of the `workerd` globals.
 * @returns The Durable Object class to export from the Worker module.
 * @throws `Error` when no gateway is recorded for `path`.
 */
export function createAponiaDurableObject(
  gateways: ReadonlyMap<string, DurableObjectGateway>,
  path: string,
  options: DurableObjectGatewayOptions = {},
): DurableObjectClass {
  const gateway = gateways.get(path);
  if (gateway === undefined) {
    throw new Error(
      `No gateway is recorded for "${path}"; boot the application before building its Durable Object class.`,
    );
  }
  const createPair = options.createPair ?? defaultCreatePair;
  const createUpgradeResponse = options.createUpgradeResponse ?? defaultCreateUpgradeResponse;

  return class AponiaDurableObject {
    readonly #state: DurableObjectStateLike;
    readonly #sockets = new WeakMap<WebSocket, GatewaySocket>();
    readonly #topics = new Map<string, Set<WebSocket>>();

    constructor(state: DurableObjectStateLike) {
      this.#state = state;
    }

    /**
     * Answers one forwarded request.
     *
     * A request for another path answers `404`; a request without an upgrade
     * header answers `426`; a refused origin or a refused handshake answers
     * `403`. An admitted upgrade accepts the server socket, runs `open()`,
     * and returns the `101` response carrying the client socket.
     */
    async fetch(request: Request): Promise<Response> {
      if (slicePathname(request.url) !== path) {
        return new Response("Not Found", { status: 404 });
      }
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Upgrade Required", { status: 426 });
      }
      const originRefusal = refuseOrigin(request, gateway.plan);
      if (originRefusal !== undefined) {
        return originRefusal;
      }
      // The optional call runs the handshake only when the gateway declares
      // one. The dispatcher converts a throwing guard into a 403 response
      // itself, so there is no throw here to catch.
      const refusal = await gateway.hooks.handshake?.(request);
      if (refusal !== undefined) {
        return refusal;
      }
      const pair = createPair();
      const server = pair[1];
      this.#state.acceptWebSocket(server);
      const socket = this.#toGatewaySocket(server, request);
      this.#sockets.set(server, socket);
      await gateway.hooks.open(socket);
      return createUpgradeResponse(pair[0]);
    }

    /**
     * Runs one message the runtime delivers for an attached socket.
     *
     * A socket the rebuilt instance has never seen — the object hibernated
     * and woke for this message — re-runs `open()` first, so the guards
     * decide the resumed socket before any handler runs.
     */
    async webSocketMessage(webSocket: WebSocket, message: string | ArrayBuffer): Promise<void> {
      const socket = await this.#socketFor(webSocket);
      const text = typeof message === "string" ? message : new TextDecoder().decode(message);
      await gateway.hooks.message(socket, text);
    }

    /** Runs the disconnect lifecycle for a socket the runtime closed. */
    async webSocketClose(
      webSocket: WebSocket,
      _code: number,
      _reason: string,
      _wasClean: boolean,
    ): Promise<void> {
      const socket = this.#sockets.get(webSocket);
      if (socket === undefined) {
        return;
      }
      this.#forget(webSocket);
      await gateway.hooks.close(socket);
    }

    /** Closes a socket the runtime reports an error for. */
    async webSocketError(webSocket: WebSocket, _error: unknown): Promise<void> {
      const socket = this.#sockets.get(webSocket);
      if (socket !== undefined) {
        this.#forget(webSocket);
      }
      webSocket.close(1011, "Internal error");
    }

    /**
     * Returns the adapter for a socket, admitting a resumed one first.
     *
     * `open()` runs for a socket this instance has never seen; a socket it
     * already admitted returns its adapter unchanged. `open()` never rejects:
     * it reports a refusal by closing the socket itself, and `message()`
     * re-checks admission before dispatching, so there is no failure here
     * to catch.
     */
    async #socketFor(webSocket: WebSocket): Promise<GatewaySocket> {
      const known = this.#sockets.get(webSocket);
      if (known !== undefined) {
        return known;
      }
      const socket = this.#toGatewaySocket(webSocket);
      this.#sockets.set(webSocket, socket);
      await gateway.hooks.open(socket);
      return socket;
    }

    #toGatewaySocket(native: WebSocket, request?: Request): GatewaySocket {
      return {
        ...(request === undefined ? {} : { request }),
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
  };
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

/** Creates a `WebSocketPair` from the `workerd` global. */
function defaultCreatePair(): WebSocketPairLike {
  const pair = (globalThis as { readonly WebSocketPair?: new () => WebSocketPairLike })
    .WebSocketPair;
  if (pair === undefined) {
    throw new Error(
      "WebSocketPair is not available on this runtime; run the gateway in a Durable Object on Cloudflare Workers.",
    );
  }
  return new pair();
}

/** Builds the `101` response carrying the client socket, the `workerd` way. */
function defaultCreateUpgradeResponse(client: WebSocket): Response {
  return new Response(null, {
    status: 101,
    webSocket: client,
  } as ResponseInit & { readonly webSocket: WebSocket });
}
