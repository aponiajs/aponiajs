import { describe, expect, test } from "bun:test";
import { describeValidatorKind } from "./validation.ts";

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
