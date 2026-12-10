import { expect, test } from "bun:test";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "../src/app.module.ts";

/** The application as `main.ts` boots it, with the health probes on. */
async function boot() {
  return AponiaFactory.create(AppModule, { logger: false, health: true });
}

test("serves the OpenAPI document for every route the application declares", async () => {
  const application = await boot();
  try {
    const response = await application.handle(new Request("http://localhost/openapi/json"));
    expect(response.status).toBe(200);

    const document = (await response.json()) as {
      info: { title: string; version: string };
      paths: Record<string, Record<string, unknown>>;
    };
    expect(document.info.title).toBe("Basic example");
    expect(document.paths["/greetings"]).toBeDefined();
    expect(document.paths["/greetings"].get).toBeDefined();
  } finally {
    await application.close();
  }
});

test("serves Prometheus metrics at /metrics", async () => {
  const application = await boot();
  try {
    // One request first, so the request counters have something to report.
    await application.handle(new Request("http://localhost/greetings"));

    const response = await application.handle(new Request("http://localhost/metrics"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(await response.text()).toContain("http_requests_total");
  } finally {
    await application.close();
  }
});

test("answers the liveness and readiness probes", async () => {
  const application = await boot();
  try {
    for (const path of ["/health/live", "/health/ready"]) {
      const response = await application.handle(new Request(`http://localhost${path}`));
      expect(response.status).toBe(200);
    }
  } finally {
    await application.close();
  }
});
