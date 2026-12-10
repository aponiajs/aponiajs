/**
 * An Azure Functions Node.js v4 HTTP trigger request.
 *
 * Only the fields this adapter reads are declared; the real `@azure/functions`
 * `HttpRequest` satisfies this shape, so the adapter needs no `@azure/functions`
 * dependency. A request may carry more.
 */
export interface AzureHttpRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/**
 * An Azure Functions Node.js v4 HTTP response.
 *
 * The body is text for a text response and `Uint8Array` for a binary one; a
 * missing body means an empty response. Cookies travel as the `cookies` array,
 * separate from `headers`, the way the v4 model expects them.
 */
export interface AzureHttpResponse {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly cookies?: readonly string[];
  readonly body?: string | Uint8Array;
}

/**
 * The Azure Functions Node.js v4 HTTP handler this adapter builds: it takes
 * the trigger's request and returns the response the function answers with.
 */
export type AzureFunctionsHandler = (
  request: AzureHttpRequest,
  context?: unknown,
) => Promise<AzureHttpResponse>;
