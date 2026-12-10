# @aponiajs/compiler — Agent Guide

Read the [repository guide](../../AGENTS.md) first. This file covers only what is
specific to this package.

## What this package owns

The build-time compiler: the dependency-injection plan for a dynamic module
registration, and the contract a generated route invoker must satisfy. It is
pure TypeScript with no runtime dependency: it reads descriptor data and
emitted source text, and it never runs an application, reads a request, or
imports a platform.

| Domain        | Owns                                                                                    |
| ------------- | --------------------------------------------------------------------------------------- |
| `di-plan/`    | `buildDynamicModuleDiPlan`: a registration read as its providers and lowered imports    |
| `invoker/`    | `GENERATED_INVOKER_STAGE_ORDER` and `checkGeneratedInvokerContract` over emitted source |
| `interfaces/` | the DI-plan contracts                                                                   |

`src/index.ts` is the only public barrel. Type-only contracts live in
`interfaces/<name>.interface.ts`.

## The D-13 split (decided, 2.0.0-alpha.0, no alias)

Before this split the package named `compiler` held a borrow/lifetime/
typestate runtime and no compiler. D-13 breaks the name in `2.0.0-alpha.0`
with no alias period, so the rename lands as a clean break:

- The borrow/lifetime/typestate/shared runtime moved verbatim to
  `@aponiajs/lifetimes`, with the same public API. `core`, `database`, and
  `queue` import it from there now. External imports of the borrow API from
  `@aponiajs/compiler` break — that is the point of the major — and the
  `aponia upgrade` codemod rewrites them to `@aponiajs/lifetimes` (out of
  scope for this track).
- This package now holds the build-time compiler's own surfaces: the DI plan
  (`di-plan/`) and the generated-invoker contract (`invoker/`).

Why the engine did not move with it. The real compiler engine — one engine,
three entry points (`aponia dev`, `aponia build`, `aponia check`) — lives in
`packages/cli/src/compiler/compiler-engine.ts`, and its closure reaches the
whole analysis (`check/safety-rules.ts` reads `generation/controller-routes.ts`
and `generation/module-descriptors.ts`, which the descriptor track owns).
Moving the engine here would mean moving that analysis too, in the same
change that splits the package. That move is the follow-up, not this one:
`scan/`, `descriptor/`, and `diagnostics/` are the engine's home when it
moves, and the CLI keeps owning the engine until then — `aponia check` must
keep working, and it does, through the CLI's engine, unchanged by this
split. Do not move the engine in a drive-by change; move it whole, with its
analysis and its tests, or not at all.

## Invariants

- **A plan replays source text.** A DI plan copies `forRoot` option and
  factory text verbatim, including any secret literal present in source.
  Never put real secrets in `forRoot` options, and never write a plan — or
  the option text inside it — to a log, a diagnostic, or any new surface.
  This package logs nothing.
- **A plan mirrors `moduleOptionsProviders`.** The providers a plan states
  are the providers that function in `@aponiajs/common` contributes for the
  same registration: sync literal as a value provider, `useFactory` as one
  factory provider over `inject` (a Promise-returning factory is awaited
  before validation), `useClass` as an options provider over the factory
  class plus a class provider for it, `useExisting` as an options provider
  over the existing provider with no second instance. Never reintroduce a
  second async-options switch; if the runtime lowering changes, this plan
  changes with it.
- **An unlowerable import declines the plan.** An async `imports` entry the
  resolver cannot lower returns no plan rather than a plan that drops the
  import: a module that resolves against a module the generated code cannot
  name would boot a different graph than the one the application declared.
- **The invoker contract is checked, not claimed.** `checkGeneratedInvokerContract`
  proves only what emitted source text can prove: the frozen stage order and
  no `Reflect.getMetadata` in the hot path. Guard-before-decode, the
  `interceptBefore` short-circuit, and the synchronous return are proven by
  booting generated invokers, never by reading their text.
- **No runtime dependency.** This package imports nothing at runtime. Do not
  add a platform, container, or `ts-morph` edge: the engine that parses
  source stays in the CLI until the follow-up move.

## Tests

`src/**/*.spec.ts` under Bun, `test/*.conformance.ts` under Vite+. Unit cases
cover every registration form (sync empty/literal/function, async
`useFactory`/`useClass`/`useExisting`, a Promise-returning factory, a
registration-call import lowered recursively, and every decline), the
invoker stage order, and the contract findings.
