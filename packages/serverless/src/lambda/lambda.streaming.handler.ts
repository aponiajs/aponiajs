import { toFetchHandler } from "../fetch/fetch.handler.ts";
import type {
  CreateStreamingLambdaHandlerOptions,
  LambdaResponseStream,
  LambdaStreamingHandler,
  LambdaStreamingRuntime,
  ServerlessApplication,
} from "../interfaces/lambda.interface.ts";
import { toRequest, toStreamingMetadata } from "./lambda.handler.ts";

/**
 * Builds an AWS Lambda handler that streams its response with Lambda response
 * streaming (`awslambda.streamifyResponse`) instead of buffering it.
 *
 * This is a separate path from {@link createLambdaHandler}: the buffered
 * handler reads the whole body with `readBody` and returns a result object,
 * while this handler writes the response metadata and then pipes the body
 * chunk by chunk to the stream. A large body never sits whole in memory, and
 * an SSE endpoint's first event reaches the client before the response
 * completes. Nothing about the buffered path changes when this handler is
 * used — `createLambdaHandler` keeps its behavior exactly.
 *
 * The application is still booted once by the caller, before the first
 * request: cold start boots the whole module graph, exactly as the buffered
 * handler does. There is no lazy initialization here.
 *
 * The function must run on the Lambda Node.js runtime with response streaming
 * enabled, so the `awslambda` global is present. Outside Lambda, pass an
 * explicit `runtime` — tests pass a recording fake. When neither is
 * available, creating the handler throws instead of failing on the first
 * invocation.
 *
 * A failure before the metadata is written rejects the invocation, the way a
 * failure in the buffered handler does. A failure mid-stream ends the stream
 * and the error still surfaces to Lambda.
 *
 * @param application - The application whose `handle` answers each event.
 * @param options - The streaming runtime; defaults to the Lambda `awslambda` global.
 * @returns The streaming handler Lambda invokes with a response stream.
 */
export function createStreamingLambdaHandler(
  application: ServerlessApplication,
  options: CreateStreamingLambdaHandlerOptions = {},
): LambdaStreamingHandler {
  const runtime = options.runtime ?? defaultStreamingRuntime();
  if (runtime === undefined) {
    throw new Error(
      "Lambda response streaming needs the Lambda Node.js runtime: enable response streaming " +
        "on the function and run it on Node.js 20 or later, or pass an explicit `runtime` " +
        "option to `createStreamingLambdaHandler`.",
    );
  }
  const handle = toFetchHandler(application);
  return runtime.streamifyResponse(async (event, responseStream) => {
    const request = toRequest(event);
    const response = await handle(request);
    const metadata = toStreamingMetadata(response);
    const stream = runtime.HttpResponseStream.from(responseStream, metadata);
    await pipeResponseBody(response, stream);
  });
}

/**
 * Pipes the response body to the stream one chunk at a time. The body is
 * never read whole: each chunk is written as soon as the application produces
 * it, so the first chunk reaches the client before the source stream ends. An
 * empty body ends the stream at once.
 */
async function pipeResponseBody(response: Response, stream: LambdaResponseStream): Promise<void> {
  const body = response.body;
  if (body === null) {
    stream.end();
    return;
  }
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value.byteLength > 0) {
        stream.write(value);
      }
    }
  } finally {
    reader.releaseLock();
    stream.end();
  }
}

/**
 * The minimal subset of the Lambda Node.js runtime's `awslambda` global this
 * handler needs. The runtime object is read once, when the handler is
 * created, and its methods are called on the global so no binding is lost.
 */
interface AwsLambdaGlobal {
  readonly streamifyResponse: LambdaStreamingRuntime["streamifyResponse"];
  readonly HttpResponseStream: LambdaStreamingRuntime["HttpResponseStream"];
}

function defaultStreamingRuntime(): LambdaStreamingRuntime | undefined {
  const awslambda = (globalThis as { readonly awslambda?: AwsLambdaGlobal }).awslambda;
  if (
    awslambda === undefined ||
    typeof awslambda.streamifyResponse !== "function" ||
    awslambda.HttpResponseStream === undefined ||
    typeof awslambda.HttpResponseStream.from !== "function"
  ) {
    return undefined;
  }
  return {
    streamifyResponse: (handler) => awslambda.streamifyResponse(handler),
    HttpResponseStream: {
      from: (responseStream, metadata) =>
        awslambda.HttpResponseStream.from(responseStream, metadata),
    },
  };
}
