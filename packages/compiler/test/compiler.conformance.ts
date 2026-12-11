import {
  buildDynamicModuleDiPlan,
  checkGeneratedInvokerContract,
  GENERATED_INVOKER_STAGE_ORDER,
} from "../src/index.ts";

type VitePlusTest = typeof import("vite-plus/test");

declare const test: VitePlusTest["test"];
declare const expect: VitePlusTest["expect"];

test("the stage order is match, guard, decode, handler, serialize", () => {
  expect([...GENERATED_INVOKER_STAGE_ORDER]).toEqual([
    "match",
    "guard",
    "decode",
    "handler",
    "serialize",
  ]);
});

test("a sync literal registration plans to one value provider", () => {
  const result = buildDynamicModuleDiPlan({
    moduleClass: "CacheModule",
    method: "forRoot",
    kind: "sync",
    source: "CacheModule.forRoot({ ttlMs: 60000 })",
    sync: { form: "literal", options: "{ ttlMs: 60000 }" },
    async: undefined,
  });

  expect(result.plan?.providers).toEqual([
    {
      kind: "value",
      provide: "MODULE_OPTIONS_TOKEN",
      expression: "provideValue(MODULE_OPTIONS_TOKEN, { ttlMs: 60000 })",
    },
  ]);
});

test("the contract checker accepts a module that states the stage order", () => {
  expect(
    checkGeneratedInvokerContract(
      'export const generatedInvokerStageOrder = Object.freeze(["match", "guard", "decode", "handler", "serialize"]);',
    ),
  ).toEqual([]);
});
