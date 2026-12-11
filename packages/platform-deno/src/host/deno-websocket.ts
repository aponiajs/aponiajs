import type {
  GatewayHooks,
  GatewayPlan,
  GatewayServerOptions,
  GatewaySocket,
} from "@aponiajs/common";
import { slicePathname } from "@aponiajs/common";
import type { DenoUpgradeWebSocketFunction } from "./deno-runtime.ts";

/** How often the sweep checks idle sockets, in milliseconds. */
const SWEEP_INTERVAL_MS = 30_000;

/** One live socket and the liveness the sweep reads. */
interface SocketState {
  /** The last message the socket sent, in milliseconds. */
  lastActivity: number;
}

/**
 * The WebSocket runtime one Deno listener owns.
 *
 * It upgrades through `Deno.upgradeWebSocket`: the origin allowlist first,
 * then the gateway's handshake guards through `hooks.handshake`, so a refused
 * client receives an HTTP refusal, never an opened socket. The handshake
 * verdict is memoized by the upgrade request, so `open()` does not evaluate
 * the same guards a second time. Hono and H3 keep on-open behavior because
 * they never call `handshake`.
 *
 * The web `WebSocket` API exposes no ping frame, so `sendPings` has no wire
 * effect here: the sweep enforces the idle timeout only, and a socket idle
 * longer than the configured window is closed with `1008`. `maxPayloadLength`
 * is enforced per message by the shared dispatcher.
 */
export class DenoWebSocketRuntime {
  readonly #upgrade: DenoUpgradeWebSocketFunction;
  readonly #options: GatewayServerOptions;
  readonly #sockets = new Map<WebSocket, SocketState>();
  readonly #topics = new Map<string, Set<WebSocket>>();
  readonly #sweepIntervalMs: number;
  #timer: ReturnType<typeof setInterval> | undefined;

  /**
   * @param upgradeWebSocket - The `Deno.upgradeWebSocket` function.
   * @param options - The gateway idle and payload policy.
   * @param sweepIntervalMs - How often the sweep runs. The listener uses the
   * default; a case passes a short interval so the sweep is observable
   * without waiting out the production cadence.
   */
  constructor(
    upgradeWebSocket: DenoUpgradeWebSocketFunction,
    options: GatewayServerOptions,
    sweepIntervalMs: number = SWEEP_INTERVAL_MS,
  ) {
    this.#upgrade = upgradeWebSocket;
    this.#options = options;
    this.#sweepIntervalMs = sweepIntervalMs;
  }

  /**
   * Decides one upgrade and, when it is admitted, returns the `101` response.
   *
   * A gateway the listener does not mount answers `404`; a refused origin or
   * a refused handshake answers `403`. The caller returns the response to
   * `Deno.serve`, which completes the upgrade.
   *
   * @param request - The upgrade request.
   * @param gateways - The gateways the application mounted, by path.
   * @returns The response the serve handler returns.
   */
  async upgrade(
    request: Request,
    gateways: ReadonlyMap<string, { readonly plan: GatewayPlan; readonly hooks: GatewayHooks }>,
  ): Promise<Response> {
    const gateway = gateways.get(slicePathname(request.url));
    if (gateway === undefined) {
      return new Response("Not Found", { status: 404 });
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
    const { socket, response } = this.#upgrade(request);
    this.#wire(socket, gateway, request);
    return response;
  }

  /** Starts the idle sweep, when an idle timeout is configured. */
  startSweep(): void {
    const idleTimeoutSeconds = this.#options.idleTimeoutSeconds;
    if (idleTimeoutSeconds === undefined) {
      return;
    }
    this.#timer = setInterval(() => this.#sweep(idleTimeoutSeconds), this.#sweepIntervalMs);
    this.#timer.unref();
  }

  /** Closes every socket and stops the sweep. */
  close(): void {
    if (this.#timer !== undefined) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
    for (const socket of this.#sockets.keys()) {
      socket.close(1000, "Server shutting down");
    }
  }

  #wire(
    native: WebSocket,
    gateway: { readonly plan: GatewayPlan; readonly hooks: GatewayHooks },
    request: Request,
  ): void {
    const socket = this.#toGatewaySocket(native, request);
    this.#sockets.set(native, { lastActivity: Date.now() });
    native.addEventListener("message", (event) => {
      const state = this.#sockets.get(native);
      if (state !== undefined) {
        state.lastActivity = Date.now();
      }
      // A Blob or ArrayBuffer frame decodes asynchronously; the dispatcher
      // parses the raw value as text, so the text must be awaited first.
      void (async () => {
        const text = await messageText(event.data);
        await gateway.hooks.message(socket, text);
      })().catch(() => undefined);
    });
    native.addEventListener("close", () => {
      this.#forget(native);
      void Promise.resolve(gateway.hooks.close(socket)).catch(() => undefined);
    });
    native.addEventListener("error", () => undefined);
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

  /**
   * Closes sockets idle longer than the configured window.
   *
   * Only the sweep started by `startSweep` calls this, and it starts only
   * when an idle timeout is configured, so the timeout arrives as an
   * argument rather than being re-read — and re-guarded — here.
   */
  #sweep(idleTimeoutSeconds: number): void {
    const now = Date.now();
    const idleMs = idleTimeoutSeconds * 1000;
    for (const [socket, state] of this.#sockets) {
      if (now - state.lastActivity > idleMs) {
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

/** Reads one WebSocket message as the text the envelope parser expects. */
export function messageText(data: unknown): string | Promise<string> {
  if (typeof data === "string") {
    return data;
  }
  if (data instanceof Blob) {
    return data.text();
  }
  if (data instanceof ArrayBuffer) {
    return new TextDecoder().decode(data);
  }
  if (ArrayBuffer.isView(data)) {
    return new TextDecoder().decode(data as Uint8Array<ArrayBuffer>);
  }
  return String(data);
}
