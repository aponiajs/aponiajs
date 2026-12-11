import type {
  GcpFunctionHandler,
  GcpHttpRequest,
  GcpHttpResponse,
} from "../interfaces/gcp.interface.ts";
import type { ServerlessApplication } from "../interfaces/lambda.interface.ts";
import { readResponseBody, splitResponseHeaders } from "../response-conversion.ts";
import { toFetchHandler } from "../fetch/fetch.handler.ts";

function headerValue(headers: GcpHttpRequest["headers"], name: string): string | undefined {
  if (headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  const found = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  if (found === undefined) {
    return undefined;
  }
  const value = found[1];
  return Array.isArray(value) ? value[0] : value;
}

function toHeaders(headers: GcpHttpRequest["headers"]): Headers {
  const result = new Headers();
  if (headers instanceof Headers) {
    for (const [name, value] of headers) {
      result.append(name, value);
    }
    return result;
  }
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue;
    }
    for (const one of Array.isArray(value) ? value : [value]) {
      result.append(name, one);
    }
  }
  return result;
}

function requestBody(request: GcpHttpRequest): Uint8Array | string | undefined {
  if (request.method === "GET" || request.method === "HEAD") {
    // A request with a GET or HEAD method cannot have a body; including one
    // makes the Request constructor throw.
    return undefined;
  }
  const rawBody = request.rawBody;
  if (rawBody !== undefined) {
    return rawBody;
  }
  const body = request.body;
  if (body === undefined) {
    return undefined;
  }
  if (typeof body === "string" || body instanceof Uint8Array) {
    // A Buffer is a Uint8Array, so it is covered here.
    return body;
  }
  // The framework parsed JSON (or another object) for us; re-encode it.
  return JSON.stringify(body);
}

function toRequest(request: GcpHttpRequest): Request {
  const headers = toHeaders(request.headers);
  const host = headerValue(request.headers, "host") ?? "localhost";
  const path = request.originalUrl ?? request.url ?? "/";
  return new Request(`https://${host}${path}`, {
    method: request.method,
    headers,
    body: requestBody(request),
  });
}

async function toGcpResponse(response: Response, res: GcpHttpResponse): Promise<void> {
  const { headers, cookies } = splitResponseHeaders(response);
  res.status(response.status);
  for (const [name, value] of Object.entries(headers)) {
    res.set(name, value);
  }
  if (cookies.length > 0) {
    res.set("set-cookie", cookies);
  }
  const { text, bytes } = await readResponseBody(response);
  if (bytes !== undefined) {
    res.send(Buffer.from(bytes));
    return;
  }
  // A body with no bytes is text: an empty body reads as empty text.
  // Express sends a string as text/html when no content type was set; the
  // application answered text, so declare it instead of inventing HTML.
  if (headers["content-type"] === undefined) {
    res.set("content-type", "text/plain; charset=utf-8");
  }
  res.send(text ?? "");
}

/**
 * Builds a Google Cloud Functions HTTP handler from an Aponia application.
 *
 * The functions-framework (1st gen) and Cloud Run (2nd gen) both invoke a
 * plain `(request, response)` function; the adapter turns the request into a
 * Web Fetch request, runs the application, and writes the response back
 * through the Express-style response: status, headers, `set-cookie` as one
 * array, and a text or binary body. A binary body travels as a `Buffer`,
 * never as a base64 string, so it is never corrupted by a string decode.
 *
 * The request and response types are structural, so the real Express
 * `Request` and `Response` satisfy them without the adapter depending on
 * Express.
 */
export function createGcpFunctionHandler(application: ServerlessApplication): GcpFunctionHandler {
  const handle = toFetchHandler(application);
  return async (request, response) => {
    const result = await handle(toRequest(request));
    await toGcpResponse(result, response);
  };
}
