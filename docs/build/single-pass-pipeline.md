# Single-pass pipeline

The single-pass pipeline is the opt-in v2 request pipeline for routes booted
through the shared core bootstrap (Hono, H3, Node, and Deno). It runs each request
through one function in one order — `match` → `guard` → `decode`/`validate` →
`handler` → `serialize` — with the guard before decode, and stays synchronous
when every stage is synchronous. It does not change decorators, modules, or
the handler contract, and it does not generate code: the invokers it runs are
compiled at boot from the same descriptors the old pipeline reads. Generated
invokers arrive with `aponia build`: where a generated invoker covers a route,
the pipeline runs it as the handler stage instead of its own runtime-compiled
invoker, with the same stage order and the same guard-before-decode rule.

## Contract

- Enable it per application with the `singlePassPipeline` boot option. The
  old pipeline runs when the option is unset or `false`.
- A guard runs before the body is read and before any slot is validated. A
  request that fails auth answers `403` Problem Details (`code:
  "FORBIDDEN"`) without paying parse/validate cost and without learning the
  schema through a `422`. An authenticated request with an invalid body still
  answers `422`.
- A guard that reads the validated body MUST declare `needsBody: true` on
  itself. The pipeline then decodes the body before the guards, for that route
  only. Any other guard reads the raw context, where `body` is `undefined`
  until decode runs.
- `interceptBefore` short-circuits: a settled return value other than
  `undefined` replaces the handler result. The remaining `interceptBefore`
  calls and the handler are skipped; `interceptAfter` still runs over the
  replacement value, followed by the serializer, view, and response building.
  `undefined` means "continue". On the old pipeline the return value is
  ignored and the handler always runs.
- Pipes bound to different parameters run concurrently; pipes on one parameter
  still run sequentially in declaration order. A pipe that depends on another
  parameter's pipe side effect MUST NOT rely on cross-parameter ordering.
- Validators are compiled once at boot and called directly, with no
  per-request slot lookup. A TypeBox validator with coercion converts its
  input in place when the input is not frozen, and clones a frozen input
  first. The JSON body is never cloned: the body slot compiles with coercion
  off, and `readBody` hands it a fresh `JSON.parse` result.
- The hot path performs zero `Reflect.getMetadata` calls. All metadata is
  read at boot.
- A route with no guard, pipe, interceptor, filter, or validator — and no
  body to decode, serializer, view, or SSE stream — is a direct
  `handler.call(instance)`.
- The static fast-dispatch table covers param and schema routes on this
  pipeline: one matcher is compiled per route, most specific first, and an
  exact match always wins over a parameter match. Routes with `ALL` as the
  method or a request-scoped controller are not in the table; the host router
  still answers those.

## What it does not do

- The Elysia platform mounts routes through its own compiler and ignores
  `singlePassPipeline` until its adapter wires the pipeline. Passing `true`
  there is a no-op, not an error. [open] The gap is exact:
  `packages/platform-elysia/src/interfaces/application.interface.ts` carries
  no `singlePassPipeline` option, and Elysia mounts through
  `registerCompiledElysiaRoutes` in
  `packages/platform-elysia/src/routing/route-compiler.ts`, not through the
  shared core bootstrap. Elysia still consumes generated invokers: its route
  compiler substitutes a supplied binding for the platform's own parameter
  binding, so `strictCodegen` works there without the pipeline flag.
- `strictCodegen: true` no longer refuses every route on Hono, H3, Node, and Deno. A route
  a generated invoker covers passes; a route with no generated invoker fails
  the boot with `UNSAFE_CODE_GENERATION`, unless `allowDecoratedFallback:
  true` lets it fall back to the decorated lowering — in which case the boot
  logs one line naming the route, never silently. Request-scoped controllers
  still fail under `strictCodegen`, because a generated invoker closes over
  one controller instance. The default stays `false`; flipping it to `true`
  is [open] for the v2.0.0 cut.
- The static fast-dispatch table never consults a generated invoker: an
  eligible static route is served by the table's own runtime-compiled
  invoker even when the artifact covers it. [open] The answers are the same
  — the table's invoker implements the same contract — but the emitted
  binding does not execute for those routes unless `fastDispatch: false`.
- The pipeline does not change error mapping: failures go through the route's
  filters and then to the default Problem Details mapping, and an `HttpError`
  or `HttpException` keeps the status and body its thrower declared.

## Example

```ts
import { AponiaFactory } from "@aponiajs/platform-hono";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, {
  logger: false,
  singlePassPipeline: true,
});
```

A guard that needs the validated body declares the dependency:

```ts
import { Injectable, type CanActivate, type ExecutionContext } from "@aponiajs/common";

@Injectable()
class BodyGuard implements CanActivate {
  readonly needsBody = true;

  canActivate(context: ExecutionContext): boolean {
    const body = context.getRequest<{ readonly ownerId?: string }>().body;
    return body?.ownerId !== undefined;
  }
}
```

## Generated-invoker contract

A generated invoker is one function per route that conforms to the contract
documented in
[`packages/core/src/routing/single-pass-pipeline.ts`](../../packages/core/src/routing/single-pass-pipeline.ts):
one `PlatformRouteContext` argument, a `Response` (or `Promise<Response>`)
return, the stage order above, guard refusal with the frozen `403` Problem
Details response, the `interceptBefore` short-circuit, zero `Reflect.getMetadata`
calls, and synchronous return when every stage is synchronous. The runtime
invoker `compileSinglePassInvoker` implements that contract; where a
generated invoker covers a route, `createGeneratedInvokerHandler` in
`packages/core/src/application/generated-invoker-handler.ts` composes the
emitted binding as the handler stage of the same pipeline, so the guards,
decode, interceptors, serializer, view, and SSE handling around it are the
pipeline's own. Without the `singlePassPipeline` flag, a generated invoker is
coverage-only: it satisfies `strictCodegen` for its route while the
platform's own compilation serves the request. Every generated module also
exports the frozen `generatedInvokerStageOrder`, and
`checkGeneratedInvokerContract` in `@aponiajs/compiler` proves the stage
order a module states and the absence of reflection reads in it.

## Failure behavior

- A guard refusal answers `403` with `code: "FORBIDDEN"`; the body is never
  read for that request unless a guard declares `needsBody: true`.
- An invalid body or slot on an allowed request answers `422` with `code:
  "VALIDATION_ERROR"`.
- A missing handler answers `500` with `code: "INVALID_CONTROLLER"`.
- A route that renders a view without a renderer answers `500` with `code:
  "VIEW_ENGINE_MISSING"`.

## Verification

```bash
bun test packages/core/src/routing/single-pass-pipeline.spec.ts packages/core/src/application/single-pass-bootstrap.spec.ts packages/core/src/routing/static-dispatch.spec.ts
```

Related pages: [Execution enhancers](./enhancers.md) for the guard,
interceptor, filter, and pipe contracts; [HTTP platforms and delivery
adapters](../platforms/adapters.md) for which platform honors the option.
