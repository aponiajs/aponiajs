# Safety Invariants

When a callback borrows state or a request owns a resource, application code needs a way to enforce when that access ends. `@aponiajs/compiler` provides scoped lifetimes, exclusive mutation, typestate, and single-use values. The [request context guide](./request-context.md) covers the rest of the HTTP integration.

`@aponiajs/compiler` is a safety runtime, not a compiler: it enforces these invariants while the application runs. It does not parse or transform source. The static half of the same safety story is `aponia check`, which analyses source before the application boots; see [Static safety analysis](#static-safety-analysis-aponia-check) below.

## Scoped lifetimes

Use a `Scoped<T>` handle when code may keep a reference beyond the work that owns it. `withLifetime` opens a `LifetimeScope` and exits it when the callback settles. `get()` checks that the scope is open. `moveOut()` transfers the value and revokes its handle immediately. Reading a revoked handle throws `STALE_LIFETIME`.

```ts
import { withLifetime } from "@aponiajs/compiler";

const session = await withLifetime(async (scope) => scope.track({ userId: "42" }).get(), {
  label: "request",
});

console.log(session.userId); // 42
```

The callback reads the value while the scope is open. The lifetime applies to the handle, so the returned value remains usable. A timer that captures the handle itself and calls `get()` after exit throws `STALE_LIFETIME`. A scope's `exit()` keeps the first reason and revokes children before the parent. Further calls to `exit()` have no effect. Calling `track()` after exit throws `STALE_LIFETIME`.

Use `scope.guard(object)` when callers need to access properties directly. The top-level proxy uses `Reflect.get(target, property, target)` to read properties and `Reflect.apply(method, target, args)` to call methods. Getters, `#private` fields, and `WeakMap`-backed state keep the original receiver. The proxy preserves the prototype chain and `instanceof` checks. It has its own object identity. A non-configurable, non-writable data property must return its exact value to satisfy JavaScript's proxy rules. A method read from such a property stays callable after exit.

### Request lifetimes

Call `RequestContextService.scoped()` when a handle should become stale at the response boundary. The compatibility method `current()` returns the plain context value. The shared kernel enters the scope with `Registration.run` and exits in `finally`. Elysia enters in `onRequest` and releases in both `onAfterResponse("global")` and the managed wrapper's `handle` cleanup. Release is idempotent.

The container checks that the context is still active before resolving a request-scoped provider or controller. Resolution against a closed context throws `STALE_LIFETIME`.

## Exclusive mutation

When multiple callbacks share state, choose how they handle contention. `RwCell` fails immediately on conflicting access. Readers can overlap. A writer needs exclusive access. The same rule applies across an `await` with `tryReadAsync()` and `tryWriteAsync()`. A conflict throws `BORROW_CONFLICT` with `{ operation, reason: "conflict", label, readers, writer }`.

Use `AsyncRwLock` when asynchronous callers should wait. Readers can run together. Once a writer joins the queue, later readers wait behind it. A conflicting acquisition within the same async chain throws `BORROW_CONFLICT` with `reason: "self-reentrant"`. The lock tracks the chain with `AsyncLocalStorage`. A waiter receives `reason: "timeout"` when `timeoutMs` elapses, or `reason: "aborted"` when its `AbortSignal` fires.

`RwCell` and the service from `provideSharedState` pass a deep readonly view of plain objects and arrays to a reader. Writing through that view throws `READONLY_VIEW`. A writer receives an exclusive mutable view. A successful write increments `version` on the cell or service. A captured view throws `STALE_LIFETIME` after release. `AsyncRwLock` coordinates callbacks and leaves access to the underlying data to the caller.

`provideSharedState(initial)` returns `{ token, provider, service }`. Register the provider and inject the token when other classes need the same state. The service exposes `read`, `write`, `readAsync`, and `writeAsync`.

```ts
import { provideSharedState } from "@aponiajs/compiler";

export const counter = provideSharedState({ value: 0 }, { label: "counter" });

await counter.service.writeAsync(async (state) => {
  state.value += 1;
});
```

The write holds exclusive access until the callback settles. `counter.service.read((state) => state.value)` then returns `1`.

## Typestate

When the current state determines which events are valid, describe those rules with `createStateMachine()`. The function infers literal state and event names. Each transition returns a new machine at the target state. TypeScript rejects a call that names an event unavailable from the current state.

```ts
import { createStateMachine } from "@aponiajs/compiler";

const draft = createStateMachine({
  initial: "draft",
  transitions: {
    draft: { publish: "published" },
    published: { archive: "archived" },
    archived: {},
  },
});

const published = draft.transition("publish");
published.transition("archive");
```

The first call produces a machine in `published`, where `archive` is valid. A direct call to `draft.transition("archive")` would fail type checking. The runtime validates dynamic events, states restored from storage, and transition targets. An invalid transition throws `INVALID_STATE_TRANSITION` with the source state, event, and allowed events where applicable.

The queue uses one machine for all job transitions. `run` moves a pending job to running, `complete`, `retry`, and `fail` apply to a running job, and `revive` moves a failed job back to pending. Hydration validates stored state before restoring a job. See [Queues](../services/queues.md).

## Linear consumption

Use `Owned<T>` when a value should be consumed once. `peek()` returns the value without changing the wrapper's state. `consume()` takes it, and a later call throws `CONSUMED_STATE`. Both `using` and `await using` mark the wrapper as consumed at the end of the scope. Close any underlying resource through its own cleanup API. `once(fn)` marks the call as used before invoking `fn`, so a failed first call also consumes the wrapper.

```ts
import { Owned, once } from "@aponiajs/compiler";

using lease = new Owned({ key: "42" });
const value = lease.consume();

const release = once(() => value.key);
console.log(release()); // 42
```

This example consumes the lease and runs the callback once. Database transactions use a separate lifetime scope to enforce access through their handle. Using a transaction handle after its callback throws `STALE_LIFETIME`. See [Database](../services/database.md).

## Failure codes

| Code                       | When it occurs                                                                    |
| -------------------------- | --------------------------------------------------------------------------------- |
| `STALE_LIFETIME`           | A scope, handle, or view has been revoked.                                        |
| `BORROW_CONFLICT`          | An acquisition conflicts, re-enters, times out, or is aborted.                    |
| `READONLY_VIEW`            | A caller writes through a read view.                                              |
| `CONSUMED_STATE`           | A caller tries to consume an already used value or call a `once()` wrapper again. |
| `INVALID_STATE_TRANSITION` | A machine rejects an event, a restored state, or a definition.                    |

## Deliberate limits

- Locks coordinate work within one process. Distributed coordination requires an application-supplied store.
- Deep borrow views cover plain objects and arrays. `Map`, `Set`, `Date`, and class instances pass through by reference and are readonly only at the type level.
- `scope.guard` protects the top-level access. Nested values keep their original references.
- Compile-time checks use TypeScript's existing type system plus the `aponia check` rules below. Lifetime revocation and single-use checks run at runtime.

## Static safety analysis (`aponia check`)

One compiler engine analyses source and reports findings as `error[APO-E###]` diagnostics with a `file:line:col` location, a source snippet, and a `help:` suggestion. The same engine serves three entry points:

| Entry point    | How it runs                                                       | Failure behavior                                                                                                                                                             |
| -------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aponia check` | On demand, or in CI with `--strict-safety`                        | Advisory by default; `--strict-safety` exits nonzero on any finding.                                                                                                         |
| `aponia build` | Strict safety is the default gate, before any artifact is written | Refuses the build on any finding. Pass `--no-strict-safety` to build without the gate, or `buildPlugin({ strictSafety: false })` when the build runs through the Bun plugin. |
| `aponia dev`   | Watch mode, incremental, while coding                             | Reports findings as files change and never stops the server. Pass `--no-check` to run without the watch.                                                                     |

The rules:

| Code       | Rule                                             | What it catches                                                                                                              |
| ---------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `APO-E101` | Request-scoped value stored in a singleton field | A `.current()` or `.get()` value kept in a long-lived field past the request.                                                |
| `APO-E102` | Mutable shared singleton state                   | A write to a `this.<field>` outside the constructor, unless the field is a `RwCell`, `AsyncRwLock`, or `SharedStateService`. |
| `APO-E103` | Transaction handle escaping its callback         | A transaction handle stored in a field, assigned outside its callback, or returned.                                          |
| `APO-E104` | Route body without validation                    | A route with a `@Body()` parameter and no route-schema body slot or `@Validation()` model for the body's type.               |
| `APO-E105` | Owned value never consumed or closed             | A `new Owned(...)` local that is never `.consume()`d, `.dispose()`d, declared with `using`, returned, or passed on.          |

The boot-time graph check is a separate gate with the same diagnostic shape: a route that declares `@Roles()` or `@Permissions()` without the matching guard in its enhancer chain fails boot with `UNGUARDED_AUTHORIZATION`. A route that declares both needs both guards; a global `APP_GUARD` counts for every route. See the [CLI check command](../tooling/cli.md#check).

These rules are heuristics over source, not a proof. APO-E102 does not flag a method call on a field, so `this.items.push(...)` passes; a custom guard must extend `RolesGuard` or `PermissionsGuard` to satisfy the boot-time check; and a same-named class only skips the diagnostic, never grants access. Do not describe `aponia check` as proving a program safe.

## Rust-style diagnostics

Every user-facing error, warning, and diagnostic the framework renders uses one rustc-style format: boot and dependency-injection failures, CLI errors, `aponia check` findings, and the request-time failures the log reports. One formatter renders them all — `formatDiagnostic` in `@aponiajs/common` (`packages/common/src/diagnostics/diagnostic-formatter.ts`). The rendered text is a view over a structured diagnostic (`RustDiagnostic`: code, title, location, snippet, note, help), not the only form: an `AponiaError` thrown by a converted site carries the frozen diagnostic under `details.diagnostic`, so a machine consumer reads the code, location, and help from there instead of parsing the text.

### Format

A diagnostic with a location renders a header, a `file:line:col` pointer, the source line with an underline, and the `note:` and `help:` lines:

```text
error[APO-E102]: mutable shared state in long-lived class "CounterService": field "count" is written outside the constructor
  --> src/counter.service.ts:8:5
  |
8 |     this.count += 1;
  |     ^^^^^^^^^^^^^^^^
  |
  = help: guard "count" with RwCell or SharedStateService from @aponiajs/compiler, or move the state into a request-scoped provider.
```

A diagnostic with no location — a runtime refusal with no source file, a CLI failure — renders the code, title, note, and help with no snippet, and never invents a `file:line`:

```text
error[APO-E301]: Could not find "aponia-cli.json" (or a legacy "aponia.json").
  = help: Run the command from an Aponia project root, or pass --config <path> to name the configuration file.
```

A warning uses the same shape with the `warning` keyword:

```text
warning[APO-W101]: aponia.json is deprecated; rename it to aponia-cli.json.
  = help: Rename the file to aponia-cli.json. Support will be removed in the next minor release.
```

The rules of the rendering:

- The header is `error[APO-E###]: <one-line title>` or `warning[APO-W###]: <one-line title>`.
- The `= note:` line states why the failure happened; the `= help:` line states the fix as an instruction. The note renders before the help. A multi-line help keeps its continuation lines aligned under the help text.
- The underline spans the offending characters with `^`, or the rest of the line when no span is known.
- Colors apply when the output stream is a terminal and neither `CI` nor `NO_COLOR` is set: the severity keyword and the carets render bold red for errors and bold yellow for warnings, and the `note:`/`help:` labels render bold. Piped output and CI logs stay plain text.
- HTTP response bodies do not use this format. They stay RFC 9457 Problem Details JSON (`application/problem+json`); the diagnostic format applies to terminal, CLI, and log output only.

### Code registry

| Code       | Kind               | Meaning                                                                                         |
| ---------- | ------------------ | ----------------------------------------------------------------------------------------------- |
| `APO-E101` | Safety rule        | Request-scoped value stored in a singleton field.                                               |
| `APO-E102` | Safety rule        | Mutable shared singleton state.                                                                 |
| `APO-E103` | Safety rule        | Transaction handle escaping its callback.                                                       |
| `APO-E104` | Safety rule        | Route body without validation.                                                                  |
| `APO-E105` | Safety rule        | Owned value never consumed or closed.                                                           |
| `APO-E200` | Framework fallback | A framework failure with no specific code below; the framework code travels in the note.        |
| `APO-E201` | Framework          | `MISSING_PROVIDER`: a dependency no module provides.                                            |
| `APO-E202` | Framework          | `AMBIGUOUS_PROVIDER`: two modules provide the same token.                                       |
| `APO-E203` | Framework          | `UNGUARDED_AUTHORIZATION`: a route declares authorization metadata no guard reads.              |
| `APO-E204` | Framework          | `INVALID_CONFIGURATION`: a configuration value the framework cannot use.                        |
| `APO-E205` | Framework          | `INVALID_CONFIGURATION_VALUE`: a configuration value of the wrong shape.                        |
| `APO-E206` | Framework          | `UNSAFE_CODE_GENERATION`: a build refused by the strict safety gate.                            |
| `APO-E207` | Framework          | `DUPLICATE_MODULE`: two module definitions share one identity.                                  |
| `APO-E208` | Framework          | `MODULE_CYCLE`: modules import each other in a cycle.                                           |
| `APO-E209` | Framework          | `DUPLICATE_PROVIDER`: a token declared twice in one module.                                     |
| `APO-E210` | Framework          | `PROVIDER_CYCLE`: providers depend on each other in a cycle.                                    |
| `APO-E211` | Framework          | `INVALID_EXPORT`: a module exports a token it cannot resolve.                                   |
| `APO-E212` | Framework          | `INVALID_CONTROLLER`: a controller declaration the platform cannot mount.                       |
| `APO-E213` | Framework          | `INVALID_MODULE`: a module declaration with the wrong shape.                                    |
| `APO-E214` | Framework          | `INVALID_PROVIDER`: a provider declaration with the wrong shape.                                |
| `APO-E215` | Framework          | `UNRESOLVED_CONSTRUCTOR_DEPENDENCIES`: a constructor dependency no decorator recorded.          |
| `APO-E216` | Framework          | `INVALID_VALIDATION_MODEL`: a route validator of neither Standard Schema nor TypeBox kind.      |
| `APO-E217` | Framework          | `DUPLICATE_ROUTE`: two declarations claim one method and path.                                  |
| `APO-E218` | Framework          | `MISSING_REQUEST_CONTEXT`: a request-scoped resolution outside a request.                       |
| `APO-E219` | Framework          | `STALE_LIFETIME`: a request-scoped instance kept past its request.                              |
| `APO-E220` | Framework          | `ASYNC_PROVIDER_RESOLUTION`: an asynchronous provider read before the boot finished.            |
| `APO-E221` | Framework          | `UNSUPPORTED_PROVIDER_SCOPE`: a provider scope the container does not support.                  |
| `APO-E300` | CLI                | A generic CLI failure.                                                                          |
| `APO-E301` | CLI                | A CLI configuration problem: a missing or unusable project, configuration, or library contract. |
| `APO-E302` | CLI                | A build that found nothing to generate.                                                         |
| `APO-W101` | Warning            | Deprecated `aponia.json`; rename it to `aponia-cli.json`.                                       |
| `APO-W102` | Warning            | Deprecated language value in the CLI configuration.                                             |
| `APO-W103` | Warning            | Deprecated provider scope.                                                                      |
| `APO-W104` | Warning            | Security or dangerous-patch advisory from the update check.                                     |
| `APO-W105` | Warning            | Package update available from the update check.                                                 |

A code is stable across releases: search for it, or suppress a warning by it. A failure with no specific code renders as `APO-E200`, so no failure is ever unrenderable.

## Verify it

From the repository root, run the compiler specs and the safety audit. The Vite+ lane also checks public behavior through the conformance tests.

```bash
bun test packages/compiler/src
bun packages/cli/bin/aponia.ts check --strict-safety examples/reference
bun packages/cli/bin/aponia.ts check --strict-safety examples/basic
bun run test:vite-plus
```

See [@aponiajs/compiler](../../packages/compiler/README.md) for the public exports and [Request context](./request-context.md) for the HTTP integration.
