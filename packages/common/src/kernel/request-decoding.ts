import { HttpError } from "../exceptions/http-error.ts";

/** The largest body the kernel reads unless an application states another bound. */
export const defaultMaxBodyBytes = 1024 * 1024;

/**
 * Reads the query string into a plain record.
 *
 * A name that appears once answers a string; a name that repeats answers an
 * array in the order the request stated it.
 *
 * @param url - The request URL.
 * @returns The record.
 */
export function readQuery(url: URL): Readonly<Record<string, string | string[]>> {
  // A null prototype keeps a query named `constructor` or `__proto__` from
  // reaching Object.prototype and corrupting the record.
  const query: Record<string, string | string[]> = Object.create(null);
  for (const [name, value] of url.searchParams) {
    const existing = Object.hasOwn(query, name) ? query[name] : undefined;
    if (existing === undefined) {
      query[name] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      query[name] = [existing, value];
    }
  }
  return Object.freeze(query);
}

/**
 * Reads the request headers under lower-case names.
 *
 * HTTP field names are case-insensitive, so one spelling reaches both a
 * validator and a handler. A repeated field is joined with `, `, as the
 * underlying `Headers` object already does.
 *
 * @param request - The request.
 * @returns The record.
 */
export function readHeaders(request: Request): Readonly<Record<string, string>> {
  const headers: Record<string, string> = {};
  for (const [name, value] of request.headers) {
    headers[name.toLowerCase()] = value;
  }
  return Object.freeze(headers);
}

/**
 * Reads the request cookies into the `{ value }` records a handler reads.
 *
 * @param request - The request.
 * @returns The record, empty when the request carries no cookie header.
 */
export function readCookies(
  request: Request,
): Readonly<Record<string, { readonly value: string }>> {
  const header = request.headers.get("cookie");
  if (header === null || header.trim() === "") {
    return Object.freeze({});
  }

  const cookies: Record<string, { readonly value: string }> = Object.create(null);
  for (const pair of header.split(";")) {
    const separator = pair.indexOf("=");
    if (separator < 0) {
      continue;
    }
    const name = pair.slice(0, separator).trim();
    if (name === "") {
      continue;
    }
    cookies[name] = Object.freeze({ value: decode(pair.slice(separator + 1).trim()) });
  }
  return Object.freeze(cookies);
}

/**
 * Percent-decodes one value, keeping the raw value when the escape is invalid.
 *
 * `decodeURIComponent` throws on a malformed sequence such as `100%zz`; a
 * request may carry one, so the decoder falls back rather than failing the
 * request.
 */
export function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Reads the request body according to its content type.
 *
 * A `GET` or `HEAD` request has no body by contract. A body larger than the
 * bound is refused before it is read when the request states a length, and
 * after when it does not.
 *
 * @param request - The request.
 * @param maxBodyBytes - The largest body to accept, in bytes.
 * @returns The decoded body, or `undefined` when the content type states none.
 * @throws `HttpError` 413 for a body over the bound and 400 for malformed JSON.
 */
export async function readBody(
  request: Request,
  maxBodyBytes: number = defaultMaxBodyBytes,
): Promise<unknown> {
  if (request.method === "GET" || request.method === "HEAD" || request.body === null) {
    return undefined;
  }

  const declared = Number(request.headers.get("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > maxBodyBytes) {
    throw payloadTooLarge(maxBodyBytes);
  }

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  const mediaType = contentType.split(";")[0]?.trim() ?? "";

  if (mediaType === "application/json" || mediaType.endsWith("+json")) {
    const text = await readText(request, maxBodyBytes);
    if (text.trim() === "") {
      return undefined;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new HttpError("Bad Request", {
        code: "INVALID_REQUEST_BODY",
        detail: "The request body is not valid JSON.",
      });
    }
  }

  if (mediaType === "application/x-www-form-urlencoded") {
    const text = await readText(request, maxBodyBytes);
    return Object.freeze(Object.fromEntries(new URLSearchParams(text)));
  }

  if (mediaType === "multipart/form-data") {
    const body = await readBoundedBytes(request, maxBodyBytes);
    const form = await new Response(body, {
      headers: { "content-type": request.headers.get("content-type") ?? mediaType },
    }).formData();
    const fields: Record<string, unknown> = {};
    for (const [name, value] of Array.from(form.entries())) {
      const existing = fields[name];
      if (existing === undefined) {
        fields[name] = value;
      } else if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        fields[name] = [existing, value];
      }
    }
    return Object.freeze(fields);
  }

  if (mediaType.startsWith("text/")) {
    return await readText(request, maxBodyBytes);
  }

  return undefined;
}

const sharedTextDecoder = new TextDecoder();
const sharedTextEncoder = new TextEncoder();
const EMPTY_BYTES = new Uint8Array(0);

/**
 * Extracts the pathname from a request URL without constructing a `URL` instance
 * for ordinary ASCII paths.
 *
 * @internal
 */
export function slicePathname(url: string): string {
  const schemeEnd = url.indexOf("://");
  const pathStart = schemeEnd >= 0 ? url.indexOf("/", schemeEnd + 3) : 0;
  if (pathStart < 0) {
    return "/";
  }
  const queryStart = url.indexOf("?", pathStart);
  const path = queryStart < 0 ? url.slice(pathStart) : url.slice(pathStart, queryStart);
  return path.length === 0 ? "/" : path;
}

/**
 * Extracts the host (hostname plus port, when one is present) from a request
 * URL without constructing a `URL` instance, the same slice approach
 * `slicePathname` uses for the path.
 *
 * The result matches `new URL(url).host`: userinfo is stripped, the hostname
 * is lowercased, and a default port (`80` for `http`/`ws`, `443` for
 * `https`/`wss`) is dropped. A URL with no authority answers `""` instead of
 * throwing, so a host read never fails a request a malformed URL reached.
 *
 * The hostname is lowercased only when it actually holds an uppercase letter,
 * so the ordinary lowercase host costs no extra string allocation.
 *
 * @internal
 */
export function sliceHost(url: string): string {
  const schemeEnd = url.indexOf("://");
  if (schemeEnd < 0) {
    return "";
  }
  let scheme = url.slice(0, schemeEnd);
  let special = scheme === "http" || scheme === "https" || scheme === "ws" || scheme === "wss";
  if (!special) {
    scheme = scheme.toLowerCase();
    special = scheme === "http" || scheme === "https" || scheme === "ws" || scheme === "wss";
  }
  let authorityStart = schemeEnd + 3;
  // A special-scheme URL skips empty segments after the slashes, so
  // `http:///x` names host `x` exactly as `new URL` reads it.
  if (special) {
    while (url[authorityStart] === "/") {
      authorityStart += 1;
    }
  }
  let authorityEnd = url.indexOf("/", authorityStart);
  const queryStart = url.indexOf("?", authorityStart);
  if (queryStart >= 0 && (authorityEnd < 0 || queryStart < authorityEnd)) {
    authorityEnd = queryStart;
  }
  const fragmentStart = url.indexOf("#", authorityStart);
  if (fragmentStart >= 0 && (authorityEnd < 0 || fragmentStart < authorityEnd)) {
    authorityEnd = fragmentStart;
  }
  const authority =
    authorityEnd < 0 ? url.slice(authorityStart) : url.slice(authorityStart, authorityEnd);
  let hostPort = authority.slice(authority.lastIndexOf("@") + 1);
  let needsLower = false;
  for (let i = 0; i < hostPort.length; i += 1) {
    const code = hostPort.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      needsLower = true;
      break;
    }
  }
  if (needsLower) {
    hostPort = hostPort.toLowerCase();
  }
  if ((scheme === "http" || scheme === "ws") && hostPort.endsWith(":80")) {
    return hostPort.slice(0, -3);
  }
  if ((scheme === "https" || scheme === "wss") && hostPort.endsWith(":443")) {
    return hostPort.slice(0, -4);
  }
  return hostPort;
}

async function readText(request: Request, maxBodyBytes: number): Promise<string> {
  const rawLength = request.headers.get("content-length");
  const transferEncoding = request.headers.get("transfer-encoding");
  if (
    rawLength !== null &&
    (transferEncoding === null || !transferEncoding.toLowerCase().includes("chunked"))
  ) {
    const declared = Number(rawLength);
    if (Number.isFinite(declared) && declared >= 0 && declared <= maxBodyBytes) {
      const text = await request.text();
      if (
        text.length * 3 > maxBodyBytes &&
        sharedTextEncoder.encode(text).byteLength > maxBodyBytes
      ) {
        throw payloadTooLarge(maxBodyBytes);
      }
      return text;
    }
  }
  const bytes = await readBoundedBytes(request, maxBodyBytes);
  return sharedTextDecoder.decode(bytes);
}

async function readBoundedBytes(request: Request, maxBodyBytes: number): Promise<Uint8Array> {
  if (request.body === null) {
    return EMPTY_BYTES;
  }

  const reader = request.body.getReader();
  try {
    const first = await reader.read();
    if (first.done) {
      return EMPTY_BYTES;
    }
    const firstChunk = first.value;
    if (firstChunk.byteLength > maxBodyBytes) {
      await reader.cancel();
      throw payloadTooLarge(maxBodyBytes);
    }

    const second = await reader.read();
    if (second.done) {
      return firstChunk;
    }

    let total = firstChunk.byteLength + second.value.byteLength;
    if (total > maxBodyBytes) {
      await reader.cancel();
      throw payloadTooLarge(maxBodyBytes);
    }

    const chunks: Uint8Array[] = [firstChunk, second.value];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > maxBodyBytes) {
        await reader.cancel();
        throw payloadTooLarge(maxBodyBytes);
      }
      chunks.push(value);
    }

    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  } finally {
    reader.releaseLock();
  }
}

function payloadTooLarge(maxBodyBytes: number): HttpError {
  return new HttpError("Payload Too Large", {
    code: "PAYLOAD_TOO_LARGE",
    detail: `The request body exceeds ${maxBodyBytes} bytes.`,
  });
}
