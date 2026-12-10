import { toFetchHandler } from "../fetch/fetch.handler.ts";
import type {
  LambdaAlbEvent,
  LambdaHandler,
  LambdaHeaders,
  LambdaHttpEvent,
  LambdaHttpEventV1,
  LambdaHttpEventV2,
  LambdaHttpResultAlb,
  LambdaHttpResultV1,
  LambdaHttpResultV2,
  LambdaStreamingMetadata,
  ServerlessApplication,
} from "../interfaces/lambda.interface.ts";

const textContentTypes = [
  /^text\//iu,
  /^application\/(?:json|xml|javascript|problem\+json|x-www-form-urlencoded|graphql)\b/iu,
  /^image\/svg\+xml\b/iu,
];

/**
 * Builds an AWS Lambda handler for API Gateway HTTP API (payload 2.0) and REST
 * API (payload 1.0) proxy events, Application Load Balancer target events, and
 * Lambda Function URL events.
 *
 * The event becomes a standard `Request`, the application answers it through
 * `handle`, and the `Response` becomes the proxy result. A text content type
 * whose bytes are valid UTF-8 travels as text; every other body travels base64,
 * so a binary response is never corrupted by a string decode. `set-cookie`
 * headers become the payload 2.0 `cookies` array or the payload 1.0 / ALB
 * `multiValueHeaders` entry, because both gateways drop duplicate header names.
 *
 * Function URL events follow the payload 2.0 shape, so they take the same path
 * as API Gateway HTTP API events. ALB events carry the payload 1.0 shape and
 * are told apart by `requestContext.elb.targetGroupArn`.
 *
 * @param application - The application whose `handle` answers each event.
 * @returns The handler AWS Lambda invokes.
 */
export function createLambdaHandler(application: ServerlessApplication): LambdaHandler {
  const handle = toFetchHandler(application);
  return async (event) => {
    const request = toRequest(event);
    const response = await handle(request);
    if (isVersionTwo(event)) return toResultV2(response);
    if (isAlbEvent(event)) return toResultAlb(response);
    return toResultV1(response);
  };
}

/**
 * @internal Shared by the buffered and streaming handlers: every supported
 * trigger becomes a standard `Request` the same way.
 */
export function toRequest(event: LambdaHttpEvent): Request {
  if (isVersionTwo(event)) return toRequestV2(event);
  if (isAlbEvent(event)) return toRequestAlb(event);
  return toRequestV1(event);
}

/**
 * @internal Metadata a streaming response carries before its first body chunk.
 */
export function toStreamingMetadata(response: Response): LambdaStreamingMetadata {
  const { headers, cookies } = splitResponseHeaders(response);
  return {
    statusCode: response.status,
    headers,
    ...(cookies.length === 0 ? {} : { cookies }),
  };
}

function toRequestV2(event: LambdaHttpEventV2): Request {
  const host = firstHeader(event.headers, "host") ?? "localhost";
  const query =
    event.rawQueryString === undefined || event.rawQueryString === ""
      ? ""
      : `?${event.rawQueryString}`;
  const url = `https://${host}${event.rawPath}${query}`;
  const headers = new Headers();
  for (const [name, value] of Object.entries(event.headers ?? {})) {
    if (value !== undefined) {
      headers.set(name, value);
    }
  }
  if (event.cookies !== undefined && event.cookies.length > 0) {
    headers.set("cookie", event.cookies.join("; "));
  }
  const method = event.requestContext.http.method.toUpperCase();
  return new Request(url, {
    method,
    headers,
    ...bodyInit(method, event.body, event.isBase64Encoded),
  });
}

function toRequestV1(event: LambdaHttpEventV1): Request {
  return toRequestV1Shape(event);
}

/**
 * An Application Load Balancer event maps to a `Request` the same way an API
 * Gateway REST API event does: the two envelopes share the payload 1.0 shape.
 * The difference is detection, not mapping — ALB carries
 * `requestContext.elb.targetGroupArn`, and its multi-value headers come from
 * the load balancer rather than the gateway, so this mapper is covered by its
 * own fixture test against a real ALB event.
 */
function toRequestAlb(event: LambdaAlbEvent): Request {
  return toRequestV1Shape(event);
}

/**
 * The fields the payload 1.0 mapping reads. Both the REST API event and the
 * ALB event satisfy this shape.
 */
interface LambdaHttpEventV1Shape {
  readonly httpMethod: string;
  readonly path: string;
  readonly headers?: LambdaHeaders;
  readonly multiValueHeaders?: Readonly<Record<string, readonly string[] | undefined>>;
  readonly queryStringParameters?: LambdaHeaders;
  readonly multiValueQueryStringParameters?: Readonly<
    Record<string, readonly string[] | undefined>
  >;
  readonly body?: string;
  readonly isBase64Encoded?: boolean;
}

function toRequestV1Shape(event: LambdaHttpEventV1Shape): Request {
  const host =
    firstHeader(event.headers, "host") ??
    firstHeader(joinMultiValueHeaders(event.multiValueHeaders), "host") ??
    "localhost";
  const query =
    event.multiValueQueryStringParameters !== undefined
      ? toQueryString(event.multiValueQueryStringParameters)
      : toSingleQueryString(event.queryStringParameters);
  const url = `https://${host}${event.path}${query}`;
  const headers = new Headers();
  for (const [name, values] of Object.entries(event.multiValueHeaders ?? {})) {
    for (const value of values ?? []) {
      headers.append(name, value);
    }
  }
  for (const [name, value] of Object.entries(event.headers ?? {})) {
    if (value !== undefined && !headers.has(name)) {
      headers.set(name, value);
    }
  }
  const method = event.httpMethod.toUpperCase();
  return new Request(url, {
    method,
    headers,
    ...bodyInit(method, event.body, event.isBase64Encoded),
  });
}

async function toResultV1(response: Response): Promise<LambdaHttpResultV1> {
  const { headers, cookies } = splitResponseHeaders(response);
  const body = await readBody(response);
  return {
    statusCode: response.status,
    headers,
    ...(cookies.length === 0 ? {} : { multiValueHeaders: { "set-cookie": cookies } }),
    body: body.body,
    isBase64Encoded: body.base64,
  };
}

async function toResultV2(response: Response): Promise<LambdaHttpResultV2> {
  const { headers, cookies } = splitResponseHeaders(response);
  const body = await readBody(response);
  return {
    statusCode: response.status,
    headers,
    ...(cookies.length === 0 ? {} : { cookies }),
    body: body.body,
    isBase64Encoded: body.base64,
  };
}

/**
 * An Application Load Balancer target returns the payload 1.0 shape, so the
 * ALB result is the v1 result: `set-cookie` travels in `multiValueHeaders`
 * and every other header keeps its single value.
 */
async function toResultAlb(response: Response): Promise<LambdaHttpResultAlb> {
  return toResultV1(response);
}

function splitResponseHeaders(response: Response): {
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

async function readBody(response: Response): Promise<{ body: string; base64: boolean }> {
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) {
    return { body: "", base64: false };
  }
  const contentType = response.headers.get("content-type") ?? "";
  // An absent content type is the frame Elysia gives a plain string reply; a
  // response with no type is text when its bytes decode, and data otherwise.
  if (contentType === "" || textContentTypes.some((pattern) => pattern.test(contentType))) {
    try {
      const body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return { body, base64: false };
    } catch {
      // Fall through: a declared text type with invalid UTF-8 is still data.
    }
  }
  return { body: Buffer.from(bytes).toString("base64"), base64: true };
}

function bodyInit(
  method: string,
  body: string | undefined,
  base64: boolean | undefined,
): { readonly body?: string | Uint8Array } {
  if (method === "GET" || method === "HEAD" || body === undefined || body === "") {
    return {};
  }
  return { body: base64 === true ? Buffer.from(body, "base64") : body };
}

function toSingleQueryString(query: LambdaHeaders | undefined): string {
  if (query === undefined) {
    return "";
  }
  const parameters = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) {
      parameters.append(name, value);
    }
  }
  const serialized = parameters.toString();
  return serialized === "" ? "" : `?${serialized}`;
}

function toQueryString(
  multiValue: Readonly<Record<string, readonly string[] | undefined>> | undefined,
): string {
  if (multiValue === undefined) {
    return "";
  }
  const query = new URLSearchParams();
  for (const [name, values] of Object.entries(multiValue)) {
    for (const value of values ?? []) {
      query.append(name, value);
    }
  }
  const serialized = query.toString();
  return serialized === "" ? "" : `?${serialized}`;
}

function joinMultiValueHeaders(
  headers: Readonly<Record<string, readonly string[] | undefined>> | undefined,
): LambdaHeadersLike {
  const joined: Record<string, string> = {};
  for (const [name, values] of Object.entries(headers ?? {})) {
    if (values !== undefined && values.length > 0) {
      joined[name] = values.join(",");
    }
  }
  return joined;
}

type LambdaHeadersLike = Readonly<Record<string, string | undefined>>;

function firstHeader(headers: LambdaHeadersLike | undefined, name: string): string | undefined {
  if (headers === undefined) {
    return undefined;
  }
  for (const [headerName, value] of Object.entries(headers)) {
    if (headerName.toLowerCase() === name && value !== undefined && value !== "") {
      return value;
    }
  }
  return undefined;
}

function isVersionTwo(event: LambdaHttpEvent): event is LambdaHttpEventV2 {
  return "version" in event && event.version === "2.0";
}

function isAlbEvent(event: LambdaHttpEvent): event is LambdaAlbEvent {
  return (
    "requestContext" in event &&
    typeof event.requestContext === "object" &&
    event.requestContext !== null &&
    "elb" in event.requestContext
  );
}
