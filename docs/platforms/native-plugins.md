# Native Elysia Plugins

Mount a native Elysia plugin when your application needs its routes, hooks, or
request context fields. Elysia mounts the plugin with `.use()` and applies its
own scoping rules. For an introduction to plugin registration, see
[Native plugins in Learn](../learn/13-native-plugins.md).

## Mounting a plugin

Use `definePlugin` to make a native plugin available as a module import. The
clock below adds a `now` function, a shared request counter, and a per-request
`traceId`. The same-named type export lets a controller refer to the plugin in
a `HandlerContext` annotation.

```ts
// src/clock.plugin.ts
import { definePlugin } from "@aponiajs/platform-elysia";
import { Elysia } from "elysia";

export const clock = definePlugin(
  new Elysia({ name: "clock" })
    .decorate("now", () => new Date().toISOString())
    .state("requests", 0)
    .derive("global", () => ({ traceId: crypto.randomUUID() })),
  { key: "clock" },
);
export type clock = typeof clock;
```

Add `clock` to the module's `imports`. In an application with the health
controller shown below, register that controller in the same module.

```ts
import { Module } from "@aponiajs/common";
import { clock } from "./clock.plugin.ts";
import { HealthController } from "./health.controller.ts";

@Module({ imports: [clock], controllers: [HealthController] })
export class AppModule {}
```

A module descriptor accepts the same plugin import.

```ts
import { defineModule } from "@aponiajs/common";
import { clock } from "./clock.plugin.ts";

export const AppModule = defineModule({
  id: "AppModule",
  imports: [clock],
});
```

Wrap a published plugin in the same way. For this example, install the CORS
plugin for Elysia 2 with `bun add @elysia/cors@2.0.0-rc.1`.

```ts
import { definePlugin } from "@aponiajs/platform-elysia";
import { cors } from "@elysia/cors";

export const corsPlugin = definePlugin(cors(), { key: "cors" });
export type corsPlugin = typeof corsPlugin;
```

`PluginModule.register(plugin, { key })` also registers a plugin. Use
`definePlugin` when a handler needs the plugin's type. In either form, `key`
identifies the plugin in the module graph. Several imports of the same keyed
plugin mount it once. Two different plugins with the same key raise
`DUPLICATE_MODULE` during compilation.

## The `plugins` option

Pass plugin values to `AponiaFactory.create` when the decision to mount them
belongs to bootstrap. For example, choose a plugin based on configuration the
module does not own.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { cors } from "@elysia/cors";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, {
  plugins: [cors()],
});
```

The factory passes each entry to the root application's `.use()`. It mounts
these entries before module plugins and before controller routes. Request hooks
and after-response hooks both run in mount order. An `undefined` entry skips
the mount. Supply the plugin value itself because the factory performs no
container lookup for entries.

These plugins mount outside the module graph and its inspection and build
artifacts. Keep named module plugins in `imports`. The `plugins` option is also
useful when a plugin is created by a registration call and you want to keep the
root eligible for ahead-of-time descriptor generation. `aponia build` can
lower an `imports` entry when it is a single identifier that names a supported
source declaration. A registration call that returns a `DynamicModule`
causes the declaring module to be skipped. If the root is skipped, the artifact
has no root entry. It can contain an empty module record when the root was the
only module eligible for generation. Bootstrap then lowers the decorated root
and mounts its registration. See [Build-time generated module descriptors](../../packages/platform-elysia/README.md#build-time-generated-module-descriptors).

Decorated handlers can use the same context annotation whether a plugin comes
from `imports` or the `plugins` option. See [Typing what a plugin adds](#typing-what-a-plugin-adds).

## The no-annotation path

When a controller owns native routes and a plugin, use the Elysia chain inside
its `controller(...)` callback. Elysia infers `now` and `store` from `.use(clock)`
in this example. Each request to `/health` increments the counter and returns
its value with the current time.

```ts
import { defineModule } from "@aponiajs/common";
import { controller } from "@aponiajs/platform-elysia";
import { Elysia } from "elysia";

const clock = new Elysia({ name: "clock" })
  .decorate("now", () => new Date().toISOString())
  .state("requests", 0);

class HealthController {}

const healthController = controller(HealthController, (app) =>
  app.use(clock).get("/health", ({ now, store }) => {
    store.requests += 1;
    return { now: now(), requests: store.requests };
  }),
);

export const HealthModule = defineModule({
  id: "HealthModule",
  controllers: [healthController],
});
```

Use a module import when sharing the plugin among controllers or resolving its
configuration through the container.

## Plugins that need injected configuration

Use `PluginModule.registerAsync` when the plugin factory needs a provider. The
example reads `REQUEST_BUDGET` from `SettingsModule` and adds the resolved
number to the Elysia context as `budget`.

```ts
import { Module } from "@aponiajs/common";
import { PluginModule } from "@aponiajs/platform-elysia";
import { Elysia } from "elysia";
import { REQUEST_BUDGET, SettingsModule } from "./settings.module.ts";

@Module({
  imports: [
    PluginModule.registerAsync({
      key: "budget",
      imports: [SettingsModule],
      inject: [REQUEST_BUDGET],
      useFactory: (budget: number) => new Elysia({ name: "budget" }).decorate("budget", budget),
    }),
  ],
})
export class BudgetPluginModule {}
```

The factory resolves tokens using normal module visibility. Export each token
from its providing module and list that module in `imports`. An unreachable
token raises `MISSING_PROVIDER`. See the [runnable native plugins example](../../examples/native-plugins/README.md)
for the settings provider and [Authoring a plugin package](../tooling/plugin-packages.md)
for reusable registrations.

## Typing what a plugin adds

Decorated methods need an explicit context type. Module imports mount the
plugins at runtime. `HandlerContext` tells TypeScript which plugin fields the
handler can use. Save this controller as `src/health.controller.ts` when using
the clock module above.

```ts
import { Context, Controller, Get } from "@aponiajs/common";
import { type HandlerContext } from "@aponiajs/platform-elysia";
import { clock } from "./clock.plugin.ts";

@Controller("health")
export class HealthController {
  @Get()
  read(@Context() context: HandlerContext<clock>) {
    context.store.requests += 1;
    return { now: context.now(), traceId: context.traceId };
  }
}
```

The first type argument accepts a plugin, a tuple of plugins, or a route
schema. Give the plugins as the second argument when providing a route schema.

| Annotation                                        | Inferred fields                                   |
| ------------------------------------------------- | ------------------------------------------------- |
| `HandlerContext`                                  | Base context                                      |
| `HandlerContext<clock>`                           | Base context and one plugin                       |
| `HandlerContext<[clock, cache]>`                  | Base context and several plugins                  |
| `HandlerContext<typeof createUser>`               | Base context and a route schema                   |
| `HandlerContext<typeof createUser, [clock, jwt]>` | Base context, a route schema, and several plugins |

A same-named type export makes `HandlerContext<clock>` possible. If the
plugin declares only a value export, use `HandlerContext<typeof clock>`. You
can also import `HandlerContext` under a shorter name.

```ts
import { type HandlerContext as e } from "@aponiajs/platform-elysia";

read(@Context() context: e<clock>) {}
```

## Declaring the pairing once

If several controllers use the same plugin set, define an application-owned
type alias. Its default covers routes with no schema. A handler with a schema
passes its type to the alias. Keeping the alias in application source limits
its use to handlers that mount those plugins.

```ts
// src/app.context.ts
import { type RouteInputSchema, type HandlerContext } from "@aponiajs/platform-elysia";
import { cache } from "./cache.plugin.ts";
import { clock } from "./clock.plugin.ts";

export type AppContext<TSchema extends RouteInputSchema = {}> = HandlerContext<
  TSchema,
  [clock, cache]
>;
```

```ts
@Get()
read(@Context() context: AppContext) {}

@Post("/", createUser)
create(@Context() context: AppContext<typeof createUser>) {}
```

## What is typed, and what actually arrives

`HandlerContext` models the fields Elysia propagates through `.use()`. A bare
`.derive(...)` keeps its fields inside the plugin. A controller mounted beside
the plugin sees only the propagated fields. The annotation has no effect on
which values arrive at runtime.

| Plugin declaration             | Reaches a controller mounted beside it | Included in `HandlerContext` |
| ------------------------------ | -------------------------------------- | ---------------------------- |
| `.decorate(...)`               | Yes                                    | Yes                          |
| `.state(...)`                  | Yes                                    | Yes                          |
| `.derive("global", ...)`       | Yes                                    | Yes                          |
| `.derive("plugin", ...)`       | Yes                                    | Yes                          |
| `.derive(...)` without a scope | No                                     | No                           |

Use string scopes with Elysia 2. For the old `.derive({ as: "global" }, ...)`
form and `resolve` timing, see [Migrating from Elysia 1.4](./elysia-compatibility.md#migrating-from-elysia-14).

## Reaching Elysia directly

Use `configureNative` to register hooks on the root application before it
mounts controller routes. The first example returns the Elysia instance for
native calls or an Eden Treaty client.

```ts
const native = await AponiaFactory.createNative(AppModule, {
  configureNative: (application) =>
    application.onError(({ error }) => ({ message: String(error) })),
});
```

Use the managed application when you need AponiaJS lifecycle controls. It
exposes the same native application through `getNativeApplication()`.

```ts
const application = await AponiaFactory.create(AppModule, {
  configureNative: (native) => native.onError(({ error }) => ({ message: String(error) })),
});

const native = application.getNativeApplication();
```

Return the instance the callback receives. A different instance causes
`INVALID_NATIVE_APPLICATION`. Both factory paths preserve the Elysia types
accumulated in the callback. See [End-to-end types with Eden Treaty](./eden-treaty.md).

## Testing a plugin-backed route

Call `handle()` to test a plugin's effect through the route that uses it. The
clock test expects `200` and a string `now` value from the health controller.

```ts
import { expect, test } from "bun:test";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "../src/app.module.ts";

test("exposes the clock decorator", async () => {
  const application = await AponiaFactory.create(AppModule, { logger: false });
  const response = await application.handle(new Request("http://localhost/health"));

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ now: expect.any(String) });
});
```

Run the plugin tests for runtime composition and `bun run check` for their type
assertions.

```bash
bun test packages/platform-elysia/src/plugins/plugin-context.spec.ts
bun test packages/platform-elysia/src/plugins/plugin-definition.spec.ts
bun test packages/platform-elysia/src/application-plugins.spec.ts
```

[Architecture and style](../build/architecture-and-style.md) ·
[Testing](../build/testing.md) ·
[Elysia adapter README](../../packages/platform-elysia/README.md)
