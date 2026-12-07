# Compiler Invariants

When a callback borrows state or a request owns a resource, application code needs a way to enforce when that access ends. `@aponiajs/compiler` provides scoped lifetimes, exclusive mutation, typestate, and single-use values. The [request context guide](./request-context.md) covers the rest of the HTTP integration.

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
- Compile-time checks use TypeScript's existing type system. Lifetime revocation and single-use checks run at runtime.

## Verify it

From the repository root, run the compiler specs. The Vite+ lane also checks public behavior through the conformance tests.

```bash
bun test packages/compiler/src
bun run test:vite-plus
```

See [@aponiajs/compiler](../../packages/compiler/README.md) for the public exports and [Request context](./request-context.md) for the HTTP integration.
