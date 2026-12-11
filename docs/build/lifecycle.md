# Lifecycle

Use lifecycle hooks to initialize resources before an application accepts traffic and release them when it stops. A module class, singleton provider, or singleton controller participates by implementing the hook method. The application calls each hook on the instance and awaits its result.

| Hook                        | When it runs                                                                 |
| --------------------------- | ---------------------------------------------------------------------------- |
| `onModuleInit`              | After the controller mount pass and before gateway registration on Elysia.   |
| `onApplicationBootstrap`    | After routes and gateways are mounted and before the application can listen. |
| `beforeApplicationShutdown` | At the start of `close()`, before the server stops.                          |
| `onModuleDestroy`           | After the server stops.                                                      |
| `onApplicationShutdown`     | After `onModuleDestroy` completes.                                           |

Choose `onModuleInit` for work that can start after the container is ready. Use `onApplicationBootstrap` if the work needs mounted gateways. In this example, `PoolService` reserves an initialization point and a final cleanup point.

```ts
import { Injectable, type OnApplicationShutdown, type OnModuleInit } from "@aponiajs/common";

@Injectable()
export class PoolService implements OnModuleInit, OnApplicationShutdown {
  async onModuleInit(): Promise<void> {
    // The graph is instantiated and the singleton controllers exist.
  }

  onApplicationShutdown(): void {
    // Release the pool after the server stops.
  }
}
```

The interfaces check the method signatures at compile time. A class registered with `provideClass` can implement the same methods through the descriptor path. Lifecycle methods on an instance need no additional registration.

## The order

Startup traverses modules by distance from the root. Global modules and deep imports initialize first. The root initializes last. Inside each module, the module class runs first, then providers in declaration order, then controllers in declaration order. Shutdown reverses the module order for all three shutdown passes and preserves the order inside each module.

Each hook runs once per instance in its pass, including when an alias points to the same provider. Request-scoped and transient providers are outside the application lifecycle passes. Request-scoped controllers are created as requests arrive. The framework creates one instance of the `@Module()` class for its hooks. That instance sits outside the provider registry.

## When a hook fails

A startup hook that throws or rejects aborts the boot. The factory rejects with the original value and skips the remaining startup hooks. A failing shutdown hook is reported through the system logger. The framework continues the rest of the shutdown sequence.

## `close()` without `listen()`

Tests can exercise startup and shutdown hooks with `application.handle()` and `application.close()`. The application runs its shutdown hooks even if it has never bound a port. A second `close()` call leaves the completed hooks alone. See [Testing an Application](./testing.md).

## Stopping on a signal

A container runtime commonly sends `SIGTERM` to stop a process. A terminal interrupt sends `SIGINT`. To run application teardown for either signal, pass `shutdownSignals: true` to `listen()`.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./src/app.module.ts";

const application = await AponiaFactory.create(AppModule);
await application.listen(3000, { shutdownSignals: true });
```

The option works on every platform: Elysia, Hono, H3, Node, and Deno share the same application surface. You can also call `application.enableShutdownHooks()` before `listen()`. The framework installs the listeners after `listen()` succeeds. Applications driven through `application.handle()` use explicit `close()`.

When a signal arrives, the framework removes both listeners immediately and calls `close()` with the default active-connection policy. `beforeApplicationShutdown(signal)` and `onApplicationShutdown(signal)` receive the signal name. The framework re-raises the original signal after teardown, so the process exits with the original signal status. A second signal reaches the runtime's default handler immediately. This allows a second terminal interrupt to stop a process whose teardown is still running.

## Standalone application context

Use `AponiaFactory.createApplicationContext()` for a worker or command-line task that needs dependency injection and lifecycle hooks. The context initializes the provider graph without constructing or mounting controllers. It exposes `get()` for synchronous lookup, `resolve()` for asynchronous resolution, and `close()` for teardown.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./src/app.module.ts";
import { UsersService } from "./src/users/users.service.ts";

const context = await AponiaFactory.createApplicationContext(AppModule, { logger: false });
const service = context.get(UsersService);

await context.close();
```

The example reads a `UsersService` visible from `AppModule`. The two startup hooks run before the factory returns. `close()` runs the three shutdown hooks once for the context.

## Readiness and liveness

A liveness probe tells an orchestrator whether a process can answer. A readiness probe tells it whether to send requests to this application. Set `health: true` to mount both `GET` routes.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./src/app.module.ts";

const application = await AponiaFactory.create(AppModule, { health: true });
await application.listen(3000);
```

| Probe           | While serving           | During teardown, while the process can still answer |
| --------------- | ----------------------- | --------------------------------------------------- |
| `/health/live`  | `200 {"status":"pass"}` | `200 {"status":"pass"}`                             |
| `/health/ready` | `200 {"status":"pass"}` | `503 {"status":"fail"}`                             |

Readiness changes before the first shutdown hook. The orchestrator can stop sending traffic while the application still answers liveness checks. Both responses use `application/health+json` and `Cache-Control: no-store` so a probe reads the current state. The body uses only the `status` member from the expired Internet Engineering Task Force health-check draft. The two possible values are `pass` and `fail`.

Use `health: { livenessPath, readinessPath }` to set custom paths. Omit `health` to leave probes disabled. The routes sit outside the module graph and skip route middleware, guards, interceptors, and filters. They also stay outside inspection and generated artifacts. On Elysia, a probe path already claimed by a compiled `GET` controller route, or claimed by the other probe, fails boot with `DUPLICATE_ROUTE`.

## Lazy modules

Use Elysia's `LazyModuleLoader` to load a separate provider graph after the application has started. `load()` accepts a module class or descriptor, including one returned by a dynamic import. It initializes the providers and runs `onModuleInit` and `onApplicationBootstrap` for that graph.

```ts
import { AponiaFactory, LazyModuleLoader } from "@aponiajs/platform-elysia";
import { AppModule } from "./src/app.module.ts";
import { ReportsService } from "./reports/reports.service.ts";

const application = await AponiaFactory.create(AppModule);
const loader = application.get(LazyModuleLoader);
const ref = await loader.load(() =>
  import("./reports/reports.module.ts").then((m) => m.ReportsModule),
);
const reports = ref.get(ReportsService);
await ref.close();
await application.close();
```

`LazyModuleRef.get()` follows the lazy root's provider visibility. The lazy graph has no controller mount and cannot access the parent application's private providers. Close the reference when you finish with it. Its `close()` runs `beforeApplicationShutdown`, `onModuleDestroy`, and `onApplicationShutdown` once.

Run `bun run --cwd examples/lifecycle test` to verify startup and teardown. See the [Elysia package](../../packages/platform-elysia/README.md) and the [lifecycle walkthrough](../learn/10-lifecycle.md).
