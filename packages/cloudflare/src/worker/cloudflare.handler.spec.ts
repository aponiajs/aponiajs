import { describe, expect, test } from "bun:test";
import { Context, Controller, Get, Module, type RouteContext } from "@aponiajs/common";
import {
  AponiaFactory,
  cloudflareEnv,
  defineCloudflareWorker,
  toCloudflareHandler,
} from "../index.ts";
import type { CloudflareEnv } from "../index.ts";

@Controller("greetings")
class GreetingController {
  @Get()
  index(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("binding")
  binding(@Context() context: RouteContext): { readonly kv: unknown } {
    return { kv: cloudflareEnv(context)?.KV ?? null };
  }
}

@Module({ controllers: [GreetingController] })
class GreetingModule {}

const emptyCtx = {};

describe("toCloudflareHandler", () => {
  test("answers a route and 404s the rest", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const fetch = toCloudflareHandler(application);
      const response = await fetch(new Request("http://localhost/greetings"), {}, emptyCtx);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      const missing = await fetch(new Request("http://localhost/none"), {}, emptyCtx);
      expect(missing.status).toBe(404);
    } finally {
      await application.close();
    }
  });

  test("threads env into the route context as native", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const fetch = toCloudflareHandler(application);
      const env: CloudflareEnv = { KV: "kv-binding" };
      const response = await fetch(
        new Request("http://localhost/greetings/binding"),
        env,
        emptyCtx,
      );
      expect(await response.json()).toEqual({ kv: "kv-binding" });
    } finally {
      await application.close();
    }
  });

  test("answers no binding when the handler never threaded env", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/greetings/binding"));
      expect(await response.json()).toEqual({ kv: null });
    } finally {
      await application.close();
    }
  });

  test("hands env and waitUntil to the application through handle info", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const seen: { readonly native?: unknown; readonly waitUntil?: unknown }[] = [];
      const originalHandle = application.handle.bind(application);
      application.handle = ((request: Request, info?: Parameters<typeof originalHandle>[1]) => {
        if (info !== undefined) {
          seen.push(info);
        }
        return originalHandle(request, info);
      }) as typeof application.handle;
      const fetch = toCloudflareHandler(application);
      const env: CloudflareEnv = { KV: "kv-binding" };
      const waitUntil = (_work: Promise<unknown>): void => undefined;
      const response = await fetch(new Request("http://localhost/greetings"), env, { waitUntil });
      expect(response.status).toBe(200);
      expect(seen).toHaveLength(1);
      expect(seen[0]!.native).toBe(env);
      expect(typeof seen[0]!.waitUntil).toBe("function");
    } finally {
      await application.close();
    }
  });

  test("forwards a WebSocket upgrade to the Durable Object when configured", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const forwarded: Request[] = [];
      const fetch = toCloudflareHandler(application, {
        forwardUpgrade: async (request) => {
          forwarded.push(request);
          return new Response(null, { status: 200 });
        },
      });
      const response = await fetch(
        new Request("http://localhost/ws", {
          headers: { upgrade: "websocket", connection: "Upgrade" },
        }),
        {},
        emptyCtx,
      );
      expect(response.status).toBe(200);
      expect(forwarded).toHaveLength(1);
    } finally {
      await application.close();
    }
  });

  test("does not forward a plain request even when a forwarder is configured", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const fetch = toCloudflareHandler(application, {
        forwardUpgrade: async () => new Response(null, { status: 200 }),
      });
      const response = await fetch(new Request("http://localhost/greetings"), {}, emptyCtx);
      expect(response.status).toBe(200);
    } finally {
      await application.close();
    }
  });
});

describe("defineCloudflareWorker", () => {
  test("returns the entrypoint object whose fetch answers", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const worker = defineCloudflareWorker(application);
      const response = await worker.fetch(new Request("http://localhost/greetings"), {}, emptyCtx);
      expect(response.status).toBe(200);
    } finally {
      await application.close();
    }
  });
});

describe("cloudflareEnv", () => {
  test("answers undefined for a context with no native value", () => {
    expect(cloudflareEnv({} as RouteContext)).toBeUndefined();
    expect(cloudflareEnv({ native: "not-an-object" } as unknown as RouteContext)).toBeUndefined();
  });
});
