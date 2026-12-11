import { describe, expect, test } from "bun:test";
import { albEvent } from "../../test/fixtures/alb-event.ts";
import { createRecordingStreamingRuntime } from "../../test/fixtures/recording-streaming-runtime.ts";
import {
  createLambdaHandler,
  createStreamingLambdaHandler,
  type ServerlessApplication,
} from "../index.ts";

/** A delayed chunked body: each chunk is produced only after its delay. */
function delayedBody(chunks: readonly string[], delayMs: number): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      controller.close();
    },
  });
}

describe("serverless response streaming", () => {
  test("streams an SSE endpoint's first event before the response completes", async () => {
    const application: ServerlessApplication = {
      handle: () =>
        new Response(delayedBody(["data: first\n\n", "data: second\n\n"], 100), {
          headers: { "content-type": "text/event-stream" },
        }),
    };
    const recording = createRecordingStreamingRuntime();
    const streaming = createStreamingLambdaHandler(application, {
      runtime: recording.runtime,
    });
    const started = Date.now();
    await streaming(
      {
        version: "2.0",
        rawPath: "/events",
        requestContext: { http: { method: "GET" } },
      },
      { write: () => true, end: () => {} },
    );

    expect(recording.metadata()).toMatchObject({
      statusCode: 200,
      headers: { "content-type": "text/event-stream" },
    });
    expect(recording.metadataAt()).toBeGreaterThanOrEqual(started);
    const chunks = recording.chunks();
    expect(chunks).toHaveLength(2);
    expect(new TextDecoder().decode(chunks[0]?.bytes)).toBe("data: first\n\n");
    expect(new TextDecoder().decode(chunks[1]?.bytes)).toBe("data: second\n\n");
    // The first event arrived while the source was still producing the
    // second one — the handler did not wait for the full body.
    expect((chunks[1]?.at ?? 0) - (chunks[0]?.at ?? 0)).toBeGreaterThanOrEqual(50);
    expect(chunks[0]?.at ?? Number.MAX_SAFE_INTEGER).toBeLessThan(
      recording.endedAt() ?? Number.MAX_SAFE_INTEGER,
    );
    expect(recording.text()).toBe("data: first\n\ndata: second\n\n");
  });

  test("streams a 100 MB chunked body without buffering it whole", async () => {
    const chunk = "x".repeat(1024 * 1024);
    const total = 100;
    const application: ServerlessApplication = {
      handle: () =>
        new Response(
          delayedBody(
            Array.from({ length: total }, () => chunk),
            1,
          ),
          {
            headers: { "content-type": "application/octet-stream" },
          },
        ),
    };
    const recording = createRecordingStreamingRuntime();
    const streaming = createStreamingLambdaHandler(application, {
      runtime: recording.runtime,
    });
    await streaming(
      {
        version: "2.0",
        rawPath: "/download",
        requestContext: { http: { method: "GET" } },
      },
      { write: () => true, end: () => {} },
    );

    const chunks = recording.chunks();
    expect(chunks).toHaveLength(total);
    // The first chunk arrived while the source was still producing later
    // chunks — the body was piped, not buffered and flushed at the end.
    expect((chunks[total - 1]?.at ?? 0) - (chunks[0]?.at ?? 0)).toBeGreaterThanOrEqual(50);
    expect(recording.text().length).toBe(total * chunk.length);
    expect(recording.metadata()).toMatchObject({ statusCode: 200 });
  });

  test("streams an ALB event and carries its cookies in the metadata", async () => {
    const application: ServerlessApplication = {
      handle: () => {
        const response = new Response("ok");
        response.headers.append("set-cookie", "a=1; Path=/");
        return response;
      },
    };
    const recording = createRecordingStreamingRuntime();
    const streaming = createStreamingLambdaHandler(application, {
      runtime: recording.runtime,
    });
    await streaming(albEvent, { write: () => true, end: () => {} });

    expect(recording.metadata()).toMatchObject({
      statusCode: 200,
      cookies: ["a=1; Path=/"],
    });
    expect(recording.text()).toBe("ok");
  });

  test("throws when no streaming runtime is available", () => {
    expect(() => createStreamingLambdaHandler({ handle: () => new Response("ok") })).toThrow(
      /Lambda Node\.js runtime/,
    );
  });

  test("uses the awslambda global when no runtime option is passed", async () => {
    const recording = createRecordingStreamingRuntime();
    const holder = globalThis as { awslambda?: unknown };
    const previous = holder.awslambda;
    holder.awslambda = {
      streamifyResponse: recording.runtime.streamifyResponse,
      HttpResponseStream: recording.runtime.HttpResponseStream,
    };
    try {
      const streaming = createStreamingLambdaHandler({
        handle: () => new Response("from the global"),
      });
      await streaming(
        {
          version: "2.0",
          rawPath: "/",
          requestContext: { http: { method: "GET" } },
        },
        { write: () => true, end: () => {} },
      );
      expect(recording.metadata()).toMatchObject({ statusCode: 200 });
      expect(recording.text()).toBe("from the global");
    } finally {
      if (previous === undefined) {
        delete holder.awslambda;
      } else {
        holder.awslambda = previous;
      }
    }
  });

  test("throws when the awslambda global is incomplete", () => {
    const holder = globalThis as { awslambda?: unknown };
    const previous = holder.awslambda;
    try {
      holder.awslambda = {};
      expect(() => createStreamingLambdaHandler({ handle: () => new Response("ok") })).toThrow(
        /Lambda Node\.js runtime/,
      );

      holder.awslambda = { streamifyResponse: (handler: unknown) => handler };
      expect(() => createStreamingLambdaHandler({ handle: () => new Response("ok") })).toThrow(
        /Lambda Node\.js runtime/,
      );
    } finally {
      if (previous === undefined) {
        delete holder.awslambda;
      } else {
        holder.awslambda = previous;
      }
    }
  });

  test("ends the stream at once for a response with no body", async () => {
    const recording = createRecordingStreamingRuntime();
    const streaming = createStreamingLambdaHandler(
      { handle: () => new Response(null, { status: 204 }) },
      { runtime: recording.runtime },
    );
    await streaming(
      {
        version: "2.0",
        rawPath: "/empty",
        requestContext: { http: { method: "GET" } },
      },
      { write: () => true, end: () => {} },
    );
    expect(recording.metadata()).toMatchObject({ statusCode: 204 });
    expect(recording.chunks()).toHaveLength(0);
    expect(recording.endedAt()).not.toBeUndefined();
  });

  test("the buffered handler still buffers the same SSE body whole", async () => {
    const application: ServerlessApplication = {
      handle: () =>
        new Response(delayedBody(["data: first\n\n", "data: second\n\n"], 0), {
          headers: { "content-type": "text/event-stream" },
        }),
    };
    const buffered = createLambdaHandler(application);
    const result = await buffered({
      version: "2.0",
      rawPath: "/events",
      requestContext: { http: { method: "GET" } },
    });
    // The buffered path is unchanged: one string, both events, no streaming.
    expect(result).toMatchObject({
      statusCode: 200,
      body: "data: first\n\ndata: second\n\n",
      isBase64Encoded: false,
    });
  });
});
