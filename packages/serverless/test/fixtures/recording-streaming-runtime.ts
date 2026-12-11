import type {
  LambdaResponseStream,
  LambdaStreamingMetadata,
  LambdaStreamingRuntime,
} from "../../src/interfaces/lambda.interface.ts";

/** One body chunk the recording runtime observed, with its arrival time. */
export interface RecordedChunk {
  readonly at: number;
  readonly bytes: Uint8Array;
}

/**
 * A fake `awslambda` runtime that records everything the streaming handler
 * does instead of talking to Lambda: the response metadata and the moment it
 * was attached, every body chunk with its arrival time, and the moment the
 * stream ended. `streamifyResponse` is an identity wrapper — the handler runs
 * directly — and `HttpResponseStream.from` returns the recording writer, so
 * the test drives the handler exactly the way Lambda would.
 */
export interface RecordingStreamingRuntime {
  readonly runtime: LambdaStreamingRuntime;
  readonly metadata: () => LambdaStreamingMetadata | undefined;
  readonly metadataAt: () => number | undefined;
  readonly chunks: () => readonly RecordedChunk[];
  readonly endedAt: () => number | undefined;
  readonly text: () => string;
}

export function createRecordingStreamingRuntime(): RecordingStreamingRuntime {
  let metadata: LambdaStreamingMetadata | undefined;
  let metadataAt: number | undefined;
  let endedAt: number | undefined;
  const chunks: RecordedChunk[] = [];

  const runtime: LambdaStreamingRuntime = {
    streamifyResponse: (handler) => handler,
    HttpResponseStream: {
      from: (_responseStream, meta) => {
        metadata = meta;
        metadataAt = Date.now();
        const writer: LambdaResponseStream = {
          write: (chunk) => {
            chunks.push({
              at: Date.now(),
              bytes: typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk,
            });
            return true;
          },
          end: () => {
            endedAt = Date.now();
          },
        };
        return writer;
      },
    },
  };

  return {
    runtime,
    metadata: () => metadata,
    metadataAt: () => metadataAt,
    chunks: () => chunks,
    endedAt: () => endedAt,
    text: () => chunks.map((chunk) => new TextDecoder().decode(chunk.bytes)).join(""),
  };
}
