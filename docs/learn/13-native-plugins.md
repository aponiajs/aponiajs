# 13 · Native plugins

**Use when:** a native Elysia plugin provides a value or hook that your controllers need.

Several Elysia controllers can share a value or hook from a native plugin. A module import installs the plugin at runtime, and a context type lets TypeScript see the fields the plugin adds.

Use `definePlugin` to turn a native Elysia plugin into an AponiaJS module import. This clock plugin decorates the context with a `now()` function that returns an ISO timestamp. Save it in `src/clock.plugin.ts`.

```ts
import { definePlugin } from "@aponiajs/platform-elysia";
import { Elysia } from "elysia";

export const clock = definePlugin(
  new Elysia({ name: "clock" }).decorate("now", () => new Date().toISOString()),
  { key: "clock" },
);
export type clock = typeof clock;
```

The `key` identifies the plugin in the module graph. Modules that import the same keyed plugin share one installation. Two distinct plugins that claim the same key cause bootstrap to fail with `DUPLICATE_MODULE`.

## Typing the additions

The module's imports determine what is installed at runtime. In a decorated controller, use `HandlerContext` to tell TypeScript which plugin contributes `now()`. Save this controller in `src/health.controller.ts`.

```ts
import { Context, Controller, Get } from "@aponiajs/common";
import type { HandlerContext } from "@aponiajs/platform-elysia";
import type { clock } from "./clock.plugin.ts";

@Controller("health")
export class HealthController {
  @Get()
  read(@Context() context: HandlerContext<clock>) {
    return { now: context.now() };
  }
}
```

Import the plugin value and register the controller in `src/app.module.ts`. Start the application and request `GET /health`. The response contains the timestamp under `now`.

```ts
import { Module } from "@aponiajs/common";
import { clock } from "./clock.plugin.ts";
import { HealthController } from "./health.controller.ts";

@Module({ imports: [clock], controllers: [HealthController] })
export class AppModule {}
```

The first type argument of `HandlerContext` accepts one plugin, a tuple of plugins, or a route schema. The same-named type export lets handlers write `HandlerContext<clock>` directly. A controller can read values from `decorate`, `context.store` entries from `state`, and fields from global or scoped `derive` hooks. Plugin-local derives stay within their plugin. Elysia 2 uses `derive` for hooks that older plugins may declare with `resolve`.

When the plugin belongs to one controller, Elysia can infer the context inside a native `controller()` callback. Use `clock.plugin` to pass the wrapped plugin's native value to `.use()`. To try this version of `/health`, boot `HealthModule` using the [minimal startup file](./05-controllers-and-routes.md#bootstrap).

```ts
import { defineModule } from "@aponiajs/common";
import { controller } from "@aponiajs/platform-elysia";
import { clock } from "./clock.plugin.ts";

class HealthController {}

const healthController = controller(HealthController, (app) =>
  app.use(clock.plugin).get("/health", ({ now }) => ({ now: now() })),
);

export const HealthModule = defineModule({
  id: "HealthModule",
  controllers: [healthController],
});
```

## Configuration

Use `PluginModule.registerAsync` when a plugin needs values from an injected provider. The container can resolve a `ConfigService`, for example, before it runs the factory that builds the plugin.

Run `bun run example:native-plugins` from the repository root and open `http://localhost:3050/plugins`. The example returns `now` alongside other plugin additions. For asynchronous registration and context types for multiple plugins, see the [native plugins guide](../platforms/native-plugins.md) and the [Elysia adapter README](../../packages/platform-elysia/README.md).

**Previous** [12 · Logging](./12-logging.md) · **Next** [14 · Devtools](./14-devtools.md)
