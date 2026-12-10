import { expect, test } from "bun:test";
import { createOpenApiLifecycleHook, type OpenApiRuntime } from "./openapi-lifecycle.provider.ts";

function runtime(overrides: Partial<OpenApiRuntime> = {}): OpenApiRuntime {
  return {
    info: { title: "Test API", version: "1.0.0" },
    mountPath: "/openapi",
    container: () => undefined,
    ...overrides,
  };
}

function request(method: string, url: string): Request {
  return { method, url } as unknown as Request;
}

test("a non-GET request falls through to routing", async () => {
  const hook = createOpenApiLifecycleHook(runtime());

  expect(await hook.onRequest?.(request("POST", "http://localhost/openapi/json"))).toBeUndefined();
  expect(await hook.onRequest?.(request("DELETE", "http://localhost/openapi"))).toBeUndefined();
});

test("a request before the boot publishes the container answers 503", async () => {
  const hook = createOpenApiLifecycleHook(runtime());

  const response = await hook.onRequest?.(request("GET", "http://localhost/openapi/json"));

  expect(response?.status).toBe(503);
});

test("a path the hook does not own falls through, including a URL with no path", async () => {
  const hook = createOpenApiLifecycleHook(runtime());

  expect(await hook.onRequest?.(request("GET", "http://localhost/openapi/other"))).toBeUndefined();
  expect(await hook.onRequest?.(request("GET", "http://localhost"))).toBeUndefined();
});
