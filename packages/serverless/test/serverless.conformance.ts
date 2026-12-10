import { defineModule } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { albEvent } from "../test/fixtures/alb-event.ts";
import { functionUrlEvent } from "../test/fixtures/function-url-event.ts";
import { createRecordingStreamingRuntime } from "../test/fixtures/recording-streaming-runtime.ts";
import {
  createAzureFunctionsHandler,
  createGcpFunctionHandler,
  createLambdaHandler,
  createStreamingLambdaHandler,
  toFetchHandler,
  toNetlifyHandler,
  toVercelHandler,
} from "../src/index.ts";

type VitePlusTest = typeof import("vite-plus/test");

declare const test: VitePlusTest["test"];
declare const expect: VitePlusTest["expect"];

const AppModule = defineModule({ id: "ServerlessModule" });

test("answers a fetch request and a Lambda payload 2.0 event", async () => {
  const application = await AponiaFactory.create(AppModule, { logger: false });
  try {
    const fetch = toFetchHandler(application);
    expect((await fetch(new Request("https://example.test/missing"))).status).toBe(404);

    const handler = createLambdaHandler(application);
    const result = await handler({
      version: "2.0",
      rawPath: "/missing",
      requestContext: { http: { method: "GET" } },
      headers: { host: "example.test" },
    });
    expect(result.statusCode).toBe(404);
  } finally {
    await application.close();
  }
});

test("answers an Application Load Balancer event and a Function URL event", async () => {
  const application = await AponiaFactory.create(AppModule, { logger: false });
  try {
    const handler = createLambdaHandler(application);

    const alb = await handler(albEvent);
    expect(alb.statusCode).toBe(404);
    expect("cookies" in alb).toBe(false);

    const url = await handler(functionUrlEvent);
    expect(url.statusCode).toBe(404);
  } finally {
    await application.close();
  }
});

test("answers an Azure Functions request and a Cloud Functions request", async () => {
  const application = await AponiaFactory.create(AppModule, { logger: false });
  try {
    const azure = createAzureFunctionsHandler(application);
    const azureResult = await azure({
      url: "https://api.test/missing",
      method: "GET",
      headers: new Headers({ host: "api.test" }),
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    expect(azureResult.status).toBe(404);

    const gcp = createGcpFunctionHandler(application);
    let status = 0;
    await gcp(
      { method: "GET", originalUrl: "/missing", headers: { host: "api.test" } },
      {
        status(code) {
          status = code;
        },
        set() {},
        send() {},
      },
    );
    expect(status).toBe(404);
  } finally {
    await application.close();
  }
});

test("streams an SSE response's first event before the response completes", async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode("data: first\n\n"));
      await new Promise((resolve) => setTimeout(resolve, 100));
      controller.enqueue(encoder.encode("data: second\n\n"));
      controller.close();
    },
  });
  const recording = createRecordingStreamingRuntime();
  const streaming = createStreamingLambdaHandler(
    { handle: () => new Response(stream, { headers: { "content-type": "text/event-stream" } }) },
    { runtime: recording.runtime },
  );
  await streaming(
    {
      version: "2.0",
      rawPath: "/events",
      requestContext: { http: { method: "GET" } },
    },
    { write: () => true, end: () => {} },
  );

  expect(recording.metadata()?.statusCode).toBe(200);
  const chunks = recording.chunks();
  expect(chunks.length).toBe(2);
  expect(new TextDecoder().decode(chunks[0]?.bytes)).toBe("data: first\n\n");
  expect((chunks[1]?.at ?? 0) - (chunks[0]?.at ?? 0)).toBeGreaterThanOrEqual(50);
  expect(recording.text()).toBe("data: first\n\ndata: second\n\n");
});

test("answers a fetch request through the Vercel and Netlify edge handlers", async () => {
  const application = await AponiaFactory.create(AppModule, { logger: false });
  try {
    const vercel = toVercelHandler(application);
    expect((await vercel(new Request("https://example.test/missing"))).status).toBe(404);

    const netlify = toNetlifyHandler(application);
    expect((await netlify(new Request("https://example.test/missing"))).status).toBe(404);
  } finally {
    await application.close();
  }
});
