/**
 * Observation helpers for the WebSocket 403-before-upgrade spike.
 *
 * Two probes, both driven by a real client against a real listener:
 *
 * - `rawHandshake` performs the HTTP upgrade handshake with `fetch` and
 *   reports the status the server answers. A 403 here means the handshake
 *   was refused before any upgrade; a 101 means the upgrade happened.
 * - `wsAttempt` opens a real WebSocket client and records, with timings,
 *   whether the socket opened, which close code arrived, and which frames
 *   were received.
 */

export interface RawHandshakeResult {
  /** The HTTP status the handshake received, or `"fetch-error"`. */
  readonly status: number | "fetch-error";
  /** The response body for a non-101 answer, empty otherwise. */
  readonly body: string;
  /** Present only when the request itself failed. */
  readonly error?: string;
}

const SAMPLE_KEY = "dGhlIHNhbXBsZSBub25jZQ==";

/** Runs one HTTP upgrade handshake and reports the status it receives. */
export async function rawHandshake(
  url: string,
  headers: Record<string, string>,
): Promise<RawHandshakeResult> {
  try {
    const response = await fetch(url, {
      headers: {
        ...headers,
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-key": SAMPLE_KEY,
        "sec-websocket-version": "13",
      },
    });
    if (response.status === 101) {
      await response.body?.cancel().catch(() => undefined);
      return { status: 101, body: "" };
    }
    return { status: response.status, body: await response.text().catch(() => "") };
  } catch (error) {
    return { status: "fetch-error", body: "", error: String(error) };
  }
}

export interface WsAttemptResult {
  /** True when the client's `open` event fired. */
  readonly opened: boolean;
  /** Milliseconds from connect to `open`, or null when it never opened. */
  readonly openMs: number | null;
  /** True when the client's `close` event fired. */
  readonly closed: boolean;
  /** The close code the client observed, or null when it never closed. */
  readonly closeCode: number | null;
  /** The close reason the client observed. */
  readonly closeReason: string | null;
  /** Milliseconds from connect to `close`, or null when it never closed. */
  readonly closeMs: number | null;
  /** True when the client's `error` event fired. */
  readonly errored: boolean;
  /** The error message, when `errored` is true. */
  readonly errorMessage: string | null;
  /** Frames the client received before closing. */
  readonly messages: readonly string[];
}

/**
 * Opens one real WebSocket client, optionally sends one frame once open,
 * and records what the client observes until close or timeout.
 */
export async function wsAttempt(
  url: string,
  options: {
    readonly headers?: Record<string, string>;
    readonly send?: string;
    readonly waitMs?: number;
  } = {},
): Promise<WsAttemptResult> {
  const waitMs = options.waitMs ?? 5000;
  const started = Date.now();
  const messages: string[] = [];
  let opened = false;
  let openMs: number | null = null;
  let closed = false;
  let closeCode: number | null = null;
  let closeReason: string | null = null;
  let closeMs: number | null = null;
  let errored = false;
  let errorMessage: string | null = null;

  return new Promise((resolve) => {
    const socket = new WebSocket(
      url,
      options.headers === undefined ? undefined : ({ headers: options.headers } as never),
    );
    const timer = setTimeout(() => {
      try {
        socket.close();
      } catch {
        // The socket is already gone; the timeout still ends the attempt.
      }
      resolve({
        opened,
        openMs,
        closed,
        closeCode,
        closeReason,
        closeMs,
        errored,
        errorMessage,
        messages,
      });
    }, waitMs);
    socket.onopen = () => {
      opened = true;
      openMs = Date.now() - started;
      if (options.send !== undefined) {
        socket.send(options.send);
      }
    };
    socket.onmessage = (event) => {
      messages.push(String(event.data));
      try {
        socket.close();
      } catch {
        // The socket is already gone; the close event still ends the attempt.
      }
    };
    socket.onerror = (event) => {
      errored = true;
      errorMessage = String((event as ErrorEvent).message ?? "websocket error");
    };
    socket.onclose = (event) => {
      clearTimeout(timer);
      closed = true;
      closeCode = event.code;
      closeReason = event.reason;
      closeMs = Date.now() - started;
      resolve({
        opened,
        openMs,
        closed,
        closeCode,
        closeReason,
        closeMs,
        errored,
        errorMessage,
        messages,
      });
    };
  });
}

export interface PlainGetResult {
  /** The HTTP status the plain GET received, or `"fetch-error"`. */
  readonly status: number | "fetch-error";
  /** The response body, when one was read. */
  readonly body: string;
}

/** Runs one plain HTTP GET with no upgrade headers. */
export async function plainGet(
  url: string,
  headers: Record<string, string> = {},
): Promise<PlainGetResult> {
  try {
    const response = await fetch(url, { headers });
    return { status: response.status, body: await response.text().catch(() => "") };
  } catch (error) {
    return { status: "fetch-error", body: String(error) };
  }
}
