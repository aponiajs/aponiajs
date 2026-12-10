import { expect, test } from "bun:test";
import { defineCloudflareWorker, toCloudflareHandler } from "@aponiajs/cloudflare";
import { createApplication, send } from "./application.ts";

test("serves a decorated route through the Workers handler", async () => {
  const application = await createApplication();
  try {
    const fetch = toCloudflareHandler(application);
    const response = await fetch(new Request("http://localhost/api/greetings/ada"), {}, {});
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: "hello ada" });
    expect(application.platform).toBe("hono");
  } finally {
    await application.close();
  }
});

test("serves the same route through the worker entrypoint", async () => {
  const application = await createApplication();
  try {
    const worker = defineCloudflareWorker(application);
    const response = await worker.fetch(new Request("http://localhost/api/greetings/ada"), {}, {});
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: "hello ada" });
    const missing = await worker.fetch(new Request("http://localhost/api/none"), {}, {});
    expect(missing.status).toBe(404);
  } finally {
    await application.close();
  }
});

test("serves the same route in-process", async () => {
  const application = await createApplication();
  const response = await send(application, "/greetings/ada");

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ message: "hello ada" });

  await application.close();
});
