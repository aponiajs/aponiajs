import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";

/**
 * Builds the `Request` a Node listener answers with from the incoming message.
 *
 * The body is never buffered whole: the message stream becomes the request
 * body through `Readable.toWeb`, so a large upload flows through the pipeline
 * instead of landing in memory first. `duplex: "half"` is required by the
 * Web `Request` constructor whenever the body is a stream, and both Node and
 * Bun accept it. `GET` and `HEAD` carry no body by contract.
 *
 * @param message - The incoming Node request.
 * @returns The Web request the application answers.
 */
export function incomingMessageToRequest(message: IncomingMessage): Request {
  const host = message.headers.host ?? "localhost";
  const url = `http://${host}${message.url ?? "/"}`;
  const headers = new Headers();
  for (const [name, value] of Object.entries(message.headers)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(name, item);
      }
      continue;
    }
    headers.set(name, value);
  }
  const method = (message.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") {
    return new Request(url, { method, headers });
  }
  return new Request(url, {
    method,
    headers,
    body: Readable.toWeb(message),
    duplex: "half",
  });
}

/**
 * Builds the `Request` an upgrade carries, for the origin check and the
 * gateway handshake.
 *
 * An upgrade has no body, so no stream is attached; the request exists so
 * guards can read its headers through `switchToHttp()`.
 *
 * @param message - The incoming Node request.
 * @returns The Web request the upgrade decision reads.
 */
export function upgradeMessageToRequest(message: IncomingMessage): Request {
  const host = message.headers.host ?? "localhost";
  const url = `http://${host}${message.url ?? "/"}`;
  const headers = new Headers();
  for (const [name, value] of Object.entries(message.headers)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(name, item);
      }
      continue;
    }
    headers.set(name, value);
  }
  return new Request(url, { method: "GET", headers });
}
