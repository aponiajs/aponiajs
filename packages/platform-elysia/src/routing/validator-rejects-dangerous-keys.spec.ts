import { describe, expect, test } from "bun:test";
import { compileSlotValidator } from "@aponiajs/common";
import { type } from "arktype";
import { Elysia, t } from "elysia";

/**
 * B8 proof, Elysia half: ArkType through the Core validator, and what
 * Elysia's own native validation hands a handler.
 *
 * - ArkType (default): accepts a payload with dangerous keys, and the
 *   validated output still carries them — the proof fails, so no slot skips
 *   the walk for an ArkType validator.
 * - Elysia native `t.Object`: the handler receives a body Elysia already
 *   cleaned of unknown keys, so the walk finds nothing — but the generated
 *   invoker path reads `context.body` directly and never walks at all, which
 *   is why an ArkType-validated route still hands its handler a `constructor`
 *   key (see the third test). That gap is recorded here as evidence, not
 *   fixed by skipping the walk anywhere.
 */
function dangerousBody(): Record<string, unknown> {
  return JSON.parse(
    '{"name":"ada","__proto__":{"polluted":true},"constructor":{"polluted":true},"nested":{"__proto__":{"polluted":true},"ok":1}}',
  ) as Record<string, unknown>;
}

function carriesDangerousKeys(value: unknown, depth = 0): boolean {
  if (depth > 6 || value === null || typeof value !== "object") {
    return false;
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      return true;
    }
    if (carriesDangerousKeys((value as Record<string, unknown>)[key], depth + 1)) {
      return true;
    }
  }
  return false;
}

function postJson(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("B8 validator proof: ArkType and Elysia native validation", () => {
  test("ArkType default accepts dangerous keys and passes them through", async () => {
    const validator = type({ name: "string", "nested?": { ok: "number" } });
    const compiled = compileSlotValidator(validator as never, "body", false);
    expect(compiled).toBeDefined();

    let rejected = false;
    let output: unknown;
    try {
      output = await compiled!(dangerousBody());
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(false);
    expect(carriesDangerousKeys(output)).toBe(true);
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  test("Elysia native t.Object hands the handler a body without dangerous keys", async () => {
    const app = new Elysia().post(
      "/x",
      { body: t.Object({ name: t.String(), nested: t.Optional(t.Object({ ok: t.Number() })) }) },
      ({ body }) => ({
        body,
        carriesDangerous: carriesDangerousKeys(body),
      }),
    );

    const response = await app.handle(postJson("http://localhost/x", dangerousBody()));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      body: { name: "ada", nested: { ok: 1 } },
      carriesDangerous: false,
    });
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  test("Elysia native ArkType hands the handler a body that still carries constructor", async () => {
    const validator = type({ name: "string", "nested?": { ok: "number" } });
    const app = new Elysia().post("/x", { body: validator as never }, ({ body }) => ({
      body,
      carriesDangerous: carriesDangerousKeys(body),
    }));

    const response = await app.handle(postJson("http://localhost/x", dangerousBody()));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      body: Record<string, unknown>;
      carriesDangerous: boolean;
    };
    expect(payload.carriesDangerous).toBe(true);
    expect(Object.hasOwn(payload.body, "constructor")).toBe(true);
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });
});
