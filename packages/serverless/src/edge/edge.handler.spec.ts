import { describe, expect, test } from "bun:test";
import { Controller, Get, Module } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { toFetchHandler, toNetlifyHandler, toVercelHandler } from "../index.ts";

@Controller("greetings")
class GreetingController {
  @Get()
  index(): { readonly ok: boolean } {
    return { ok: true };
  }
}

@Module({ controllers: [GreetingController] })
class GreetingModule {}

describe("edge handlers", () => {
  test("answers a route through the Vercel handler, like toFetchHandler", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const vercel = toVercelHandler(application);
      const fetch = toFetchHandler(application);
      const expected = await fetch(new Request("https://example.test/greetings"));
      const response = await vercel(new Request("https://example.test/greetings"));
      expect(response.status).toBe(expected.status);
      expect(await response.json()).toEqual({ ok: true });
      const missing = await vercel(new Request("https://example.test/none"));
      expect(missing.status).toBe(404);
    } finally {
      await application.close();
    }
  });

  test("answers a route through the Netlify handler, like toFetchHandler", async () => {
    const application = await AponiaFactory.create(GreetingModule, { logger: false });
    try {
      const netlify = toNetlifyHandler(application);
      const response = await netlify(new Request("https://example.test/greetings"));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      const missing = await netlify(new Request("https://example.test/none"));
      expect(missing.status).toBe(404);
    } finally {
      await application.close();
    }
  });

  test("turns a synchronous throw from handle into a rejected promise", async () => {
    const failing = toVercelHandler({
      handle: () => {
        throw new Error("boom");
      },
    });
    const rejection = await failing(new Request("https://example.test/")).catch(
      (error: unknown) => error,
    );
    expect(rejection).toMatchObject({ message: "boom" });

    const failingNetlify = toNetlifyHandler({
      handle: () => {
        throw new Error("boom");
      },
    });
    const netlifyRejection = await failingNetlify(new Request("https://example.test/")).catch(
      (error: unknown) => error,
    );
    expect(netlifyRejection).toMatchObject({ message: "boom" });
  });
});
