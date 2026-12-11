import { describe, expect, test } from "bun:test";
import Type from "typebox";
import { compileSlotValidator, describeValidatorKind } from "./validation.ts";

/**
 * The kind name an `INVALID_VALIDATION_MODEL` refusal carries for the value
 * that was declared. The slot compiler and the pipes share it, so one unknown
 * kind reads the same way wherever it is refused.
 */
describe("describeValidatorKind", () => {
  test("names a null validator", () => {
    expect(describeValidatorKind(null)).toBe("null");
  });

  test("names a function by its name", () => {
    function named(): void {}
    expect(describeValidatorKind(named)).toBe("function named");
    // An unassigned arrow function has an empty name, so the kind carries
    // the empty name rather than "anonymous", which only applies when the
    // name property itself is missing.
    expect(describeValidatorKind(() => {})).toBe("function ");
  });

  test("names a primitive by its type", () => {
    expect(describeValidatorKind("text")).toBe("string");
    expect(describeValidatorKind(42)).toBe("number");
    expect(describeValidatorKind(true)).toBe("boolean");
  });
});

describe("compileSlotValidator zero-copy coercion (B3)", () => {
  const numberQuery = Type.Object({ n: Type.Number() });

  test("a frozen input is cloned, so the caller's record keeps its strings", () => {
    const validator = compileSlotValidator(numberQuery, "query", true)!;
    const input = Object.freeze({ n: "42" });
    expect(validator(input)).toEqual({ n: 42 });
    expect(input).toEqual({ n: "42" });
  });

  test("a non-frozen input converts in place, with no clone", () => {
    const validator = compileSlotValidator(numberQuery, "params", true)!;
    const input: { n: unknown } = { n: "42" };
    const output = validator(input);
    expect(output).toEqual({ n: 42 });
    // The same object the caller handed in carries the converted value: no
    // copy was made, because the pipeline replaces the slot with the output.
    expect(input).toEqual({ n: 42 });
  });

  test("a frozen body input with coerce disabled validates without cloning", () => {
    const validator = compileSlotValidator(Type.Object({ name: Type.String() }), "body", false)!;
    const input = Object.freeze({ name: "item" });
    expect(validator(input)).toEqual({ name: "item" });
    expect(Object.isFrozen(input)).toBe(true);
  });

  test("a frozen input that fails validation still reports the issue", () => {
    const validator = compileSlotValidator(numberQuery, "query", true)!;
    let failed = false;
    try {
      validator(Object.freeze({ n: "not-a-number" }));
    } catch (error) {
      failed = true;
      expect((error as { status: number }).status).toBe(422);
    }
    expect(failed).toBe(true);
  });
});
