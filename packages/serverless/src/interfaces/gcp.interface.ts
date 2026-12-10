/**
 * A Google Cloud Functions (functions-framework) HTTP request.
 *
 * Only the fields this adapter reads are declared; the real Express `Request`
 * satisfies this shape, so the adapter needs no Express dependency. A request
 * may carry more. The URL is `originalUrl` when set, else `url`, else `/`.
 *
 * The body arrives parsed when the framework parsed it (`body`, an object
 * for JSON or a string), or raw when it did not (`rawBody`, a `Uint8Array`
 * or a string). `rawBody` wins when both are present, because it is the
 * bytes the client actually sent.
 */
export interface GcpHttpRequest {
  readonly method: string;
  readonly url?: string;
  readonly originalUrl?: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>> | Headers;
  readonly rawBody?: Uint8Array | string | undefined;
  readonly body?: unknown;
}

/**
 * The minimal Express `Response` surface this adapter writes through.
 * `status` and `set` return the response in Express; they are typed `void`
 * here because the adapter never chains them.
 */
export interface GcpHttpResponse {
  status(code: number): void;
  set(field: string, value: string | readonly string[]): void;
  send(body?: unknown): void;
}

/**
 * The Google Cloud Functions HTTP handler this adapter builds: it takes the
 * framework's request and response and answers through the response.
 *
 * The same handler shape serves 1st gen (`functions-framework`) and 2nd gen
 * (Cloud Run): both call a plain `(request, response)` function.
 */
export type GcpFunctionHandler = (
  request: GcpHttpRequest,
  response: GcpHttpResponse,
) => Promise<void>;
