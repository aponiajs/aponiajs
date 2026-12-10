import { describe, expect, test } from "bun:test";
import { Type } from "typebox";
import { z } from "zod";
import { compileSlotValidator } from "../kernel/validation.ts";

/**
 * B8 proof: whether a slot validator already rejects dangerous keys.
 *
 * A `stripDangerousKeys` walk may only be skipped for a slot whose validator
 * provably rejects `__proto__`, `constructor`, and `prototype` at every depth
 * — a payload carrying one must fail validation, so it can never reach the
 * handler. The verdicts below are measured against `compileSlotValidator`,
 * the Core path's real validator, not assumed from documentation:
 *
 * - TypeBox `t.Object` (default): accepts, and the validated output still
 *   carries the dangerous keys.
 * - TypeBox `t.Object` with `additionalProperties: false`: rejects a
 *   top-level dangerous key, but accepts one nested inside a field whose own
 *   object schema is not strict.
 * - Zod `z.object` (default): accepts, but the validated output is stripped
 *   of dangerous keys — it does not reject them.
 * - Zod `.strict()` (including a strict nested object): rejects at both
 *   depths. It is the only kind that passes the proof, and strictness is not
 *   detectable through the public Standard Schema interface, so no slot skips
 *   the walk on the strength of this file alone.
 */
function dangerousTop(): Record<string, unknown> {
  return JSON.parse(
    '{"name":"ada","__proto__":{"polluted":true},"constructor":{"polluted":true},"prototype":{"polluted":true}}',
  ) as Record<string, unknown>;
}

function dangerousNested(): Record<string, unknown> {
  return JSON.parse('{"name":"ada","nested":{"__proto__":{"polluted":true},"ok":1}}') as Record<
    string,
    unknown
  >;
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

async function runValidator(
  validator: unknown,
  payload: unknown,
): Promise<{ readonly rejected: boolean; readonly output?: unknown }> {
  const compiled = compileSlotValidator(validator as never, "body", false);
  if (compiled === undefined) {
    throw new Error("expected a compiled validator");
  }
  try {
    return { rejected: false, output: await compiled(payload) };
  } catch {
    return { rejected: true };
  }
}

describe("B8 validator proof: dangerous keys", () => {
  test("TypeBox default accepts dangerous keys and passes them through", async () => {
    const validator = Type.Object({
      name: Type.String(),
      nested: Type.Optional(Type.Object({ ok: Type.Number() })),
    });

    const top = await runValidator(validator, dangerousTop());
    expect(top.rejected).toBe(false);
    expect(carriesDangerousKeys(top.output)).toBe(true);

    const nested = await runValidator(validator, dangerousNested());
    expect(nested.rejected).toBe(false);
    expect(carriesDangerousKeys(nested.output)).toBe(true);
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  test("TypeBox additionalProperties:false rejects only a top-level dangerous key", async () => {
    const validator = Type.Object(
      {
        name: Type.String(),
        nested: Type.Optional(Type.Object({ ok: Type.Number() })),
      },
      { additionalProperties: false },
    );

    expect((await runValidator(validator, dangerousTop())).rejected).toBe(true);

    const nested = await runValidator(validator, dangerousNested());
    expect(nested.rejected).toBe(false);
    expect(carriesDangerousKeys(nested.output)).toBe(true);
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  test("Zod default accepts dangerous keys but strips them from the output", async () => {
    const validator = z.object({
      name: z.string(),
      nested: z.object({ ok: z.number() }).optional(),
    });

    const top = await runValidator(validator, dangerousTop());
    expect(top.rejected).toBe(false);
    expect(carriesDangerousKeys(top.output)).toBe(false);

    const nested = await runValidator(validator, dangerousNested());
    expect(nested.rejected).toBe(false);
    expect(carriesDangerousKeys(nested.output)).toBe(false);
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  test("Zod strict rejects dangerous keys at the top level and nested", async () => {
    const validator = z
      .object({
        name: z.string(),
        nested: z.object({ ok: z.number() }).strict().optional(),
      })
      .strict();

    expect((await runValidator(validator, dangerousTop())).rejected).toBe(true);
    expect((await runValidator(validator, dangerousNested())).rejected).toBe(true);
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });
});
