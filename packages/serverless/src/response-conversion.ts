const textContentTypes = [
  /^text\//iu,
  /^application\/(?:json|xml|javascript|problem\+json|x-www-form-urlencoded|graphql)\b/iu,
  /^image\/svg\+xml\b/iu,
];

/**
 * Reads a response body as text when its content type is textual and its
 * bytes decode as UTF-8, and as bytes otherwise.
 *
 * A text content type with valid UTF-8 travels as text; every other body
 * travels as bytes, so a binary response is never corrupted by a string
 * decode. A text type that fails a fatal UTF-8 decode is still bytes. An
 * empty body reads as empty text.
 *
 * @internal Shared by the Lambda, Azure Functions, and Cloud Functions
 * handlers: every delivery adapter answers text and binary the same way.
 */
export async function readResponseBody(response: Response): Promise<{
  readonly text: string | undefined;
  readonly bytes: Uint8Array | undefined;
}> {
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) {
    return { text: "", bytes: undefined };
  }
  const contentType = response.headers.get("content-type") ?? "";
  // An absent content type is the frame Elysia gives a plain string reply; a
  // response with no type is text when its bytes decode, and data otherwise.
  if (contentType === "" || textContentTypes.some((pattern) => pattern.test(contentType))) {
    try {
      return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), bytes: undefined };
    } catch {
      // Fall through: a declared text type with invalid UTF-8 is still data.
    }
  }
  return { text: undefined, bytes };
}

/**
 * Splits a response's headers into single-value headers and cookies.
 *
 * `set-cookie` becomes the `cookies` array and is removed from `headers`,
 * because gateways drop duplicate header names.
 *
 * @internal Shared by the Lambda, Azure Functions, and Cloud Functions
 * handlers: every delivery adapter separates cookies the same way.
 */
export function splitResponseHeaders(response: Response): {
  readonly headers: Readonly<Record<string, string>>;
  readonly cookies: readonly string[];
} {
  const headers: Record<string, string> = {};
  for (const [name, value] of response.headers) {
    if (name.toLowerCase() !== "set-cookie") {
      headers[name] = value;
    }
  }
  const cookies = response.headers.getSetCookie();
  return { headers: Object.freeze(headers), cookies: Object.freeze([...cookies]) };
}
