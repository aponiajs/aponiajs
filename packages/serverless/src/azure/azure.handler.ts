import type {
  AzureFunctionsHandler,
  AzureHttpRequest,
  AzureHttpResponse,
} from "../interfaces/azure.interface.ts";
import type { ServerlessApplication } from "../interfaces/lambda.interface.ts";
import { readResponseBody, splitResponseHeaders } from "../response-conversion.ts";
import { toFetchHandler } from "../fetch/fetch.handler.ts";

async function requestBody(request: AzureHttpRequest): Promise<Uint8Array | string | undefined> {
  if (request.method === "GET" || request.method === "HEAD") {
    // A request with a GET or HEAD method cannot have a body; including one
    // makes the Request constructor throw, and Azure never sends one.
    return undefined;
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  return bytes.length === 0 ? undefined : bytes;
}

async function toAzureResponse(response: Response): Promise<AzureHttpResponse> {
  const { headers, cookies } = splitResponseHeaders(response);
  const { text, bytes } = await readResponseBody(response);
  return {
    status: response.status,
    headers,
    ...(cookies.length === 0 ? {} : { cookies }),
    ...(text !== undefined ? { body: text } : bytes === undefined ? {} : { body: bytes }),
  };
}

/**
 * Builds an Azure Functions Node.js v4 HTTP handler from an Aponia
 * application.
 *
 * Azure Functions invokes the handler with its trigger request; the adapter
 * turns it into a Web Fetch request, runs the application, and returns the
 * response in the v4 `HttpResponseInit` shape: a status, headers, a cookies
 * array, and a text or binary body. A binary body travels as `Uint8Array`,
 * never as a base64 string, so it is never corrupted by a string decode.
 *
 * The request and response types are structural, so the real
 * `@azure/functions` `HttpRequest` and `HttpResponseInit` satisfy them
 * without the adapter depending on `@azure/functions`.
 */
export function createAzureFunctionsHandler(
  application: ServerlessApplication,
): AzureFunctionsHandler {
  const handle = toFetchHandler(application);
  return async (request) => {
    const response = await handle(
      new Request(request.url, {
        method: request.method,
        headers: request.headers,
        body: await requestBody(request),
      }),
    );
    return toAzureResponse(response);
  };
}
