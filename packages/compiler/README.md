# @aponiajs/compiler

> The build-time compiler for an AponiaJS application: dynamic-module DI plans and the generated-invoker contract.

This package is the build-time compiler, not a runtime. It reads descriptor
data and emitted source text, and it never runs an application, reads a
request, or imports a platform. It has no runtime dependency.

In 2.0.0-alpha.0 the name was broken on purpose (D-13, no alias): the
borrow/lifetime/typestate runtime this package used to hold moved verbatim to
[`@aponiajs/lifetimes`](../lifetimes/README.md), with the same public API.
Imports of that API from `@aponiajs/compiler` break — that is the point of
the major — and the `aponia upgrade` codemod rewrites them to
`@aponiajs/lifetimes`.

## Use it

```ts
import {
  buildDynamicModuleDiPlan,
  checkGeneratedInvokerContract,
  GENERATED_INVOKER_STAGE_ORDER,
} from "@aponiajs/compiler";

// A dynamic module registration, read as the providers it contributes.
const result = buildDynamicModuleDiPlan({
  moduleClass: "CacheModule",
  method: "forRootAsync",
  kind: "async",
  source:
    "CacheModule.forRootAsync({ useFactory: (config) => ({ ttlMs: config.ttlMs }), inject: [ConfigService] })",
  sync: undefined,
  async: {
    arm: "useFactory",
    factory: "(config) => ({ ttlMs: config.ttlMs })",
    factoryClass: undefined,
    existing: undefined,
    inject: ["ConfigService"],
    imports: [],
  },
});

// The stage order every generated invoker runs in.
GENERATED_INVOKER_STAGE_ORDER; // ["match", "guard", "decode", "handler", "serialize"]

// The part of the invoker contract emitted source text can prove.
checkGeneratedInvokerContract(generatedSource); // [] when the module states the contract
```

A DI plan replays source text verbatim, including any secret literal present
in `forRoot` options: generated output replays source text, so never put real
secrets in `forRoot` options, and never write a plan to a log or a diagnostic.

The one compiler engine — `aponia dev`, `aponia build`, `aponia check` —
still lives in `@aponiajs/cli` (`packages/cli/src/compiler/compiler-engine.ts`)
until the follow-up move brings it here whole, with its analysis; see
[AGENTS.md](./AGENTS.md) for the staged decision.
