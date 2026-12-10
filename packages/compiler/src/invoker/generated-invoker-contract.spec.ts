import { describe, expect, test } from "bun:test";
import {
  checkGeneratedInvokerContract,
  GENERATED_INVOKER_STAGE_ORDER,
} from "./generated-invoker-contract.ts";

const conformingModule = [
  "export const generatedInvokerStageOrder = Object.freeze([",
  '  "match",',
  '  "guard",',
  '  "decode",',
  '  "handler",',
  '  "serialize",',
  "]);",
  "const result = instance.list();",
].join("\n");

describe("GENERATED_INVOKER_STAGE_ORDER", () => {
  test("states the single-pass stages in order: match, guard, decode, handler, serialize", () => {
    expect([...GENERATED_INVOKER_STAGE_ORDER]).toEqual([
      "match",
      "guard",
      "decode",
      "handler",
      "serialize",
    ]);
    expect(Object.isFrozen(GENERATED_INVOKER_STAGE_ORDER)).toBe(true);
  });
});

describe("checkGeneratedInvokerContract", () => {
  test("accepts a module that states the stage order and reads no reflection metadata", () => {
    expect(checkGeneratedInvokerContract(conformingModule)).toEqual([]);
  });

  test("fails a module that states no stage order", () => {
    const findings = checkGeneratedInvokerContract("const result = instance.list();");

    expect(findings.map((finding) => finding.code)).toEqual(["INVOKER_STAGE_ORDER_MISSING"]);
  });

  test("fails a module that states the stages out of order", () => {
    const findings = checkGeneratedInvokerContract(
      conformingModule.replace('"guard",\n  "decode",', '"decode",\n  "guard",'),
    );

    expect(findings.map((finding) => finding.code)).toEqual(["INVOKER_STAGE_ORDER_WRONG"]);
  });

  test("fails a module whose invoker reads reflection metadata in the hot path", () => {
    const findings = checkGeneratedInvokerContract(
      `${conformingModule}\nconst types = Reflect.getMetadata("design:paramtypes", instance);`,
    );

    expect(findings.map((finding) => finding.code)).toEqual(["INVOKER_REFLECTION"]);
  });

  test("reports every failure in one module together", () => {
    const findings = checkGeneratedInvokerContract(
      'const types = Reflect.getMetadata("design:paramtypes", instance);',
    );

    expect(findings.map((finding) => finding.code)).toEqual([
      "INVOKER_STAGE_ORDER_MISSING",
      "INVOKER_REFLECTION",
    ]);
    expect(Object.isFrozen(findings)).toBe(true);
  });
});
