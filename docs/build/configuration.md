# Configuration

A service that needs a port or a connection setting should receive a validated value from its module. Use `defineConfiguration` and a configuration provider to parse the input once and share the result. For `.env` files, named namespaces, and the Nest-style `ConfigService`, see [@aponiajs/config](../../packages/config/README.md).

## Declaring it

Define the input at the boundary where it enters the application. `defineConfiguration(schema, description?)` creates a `ConfigurationToken` that carries a Standard Schema validator. Inject the token to identify the validated value. The description appears in diagnostics and defaults to `"configuration"`. Creating the token defers reading and validation until the provider runs.

Save the declaration as `src/config.ts`.

```ts
import { defineConfiguration } from "@aponiajs/common";
import { z } from "zod";

export const AppConfig = defineConfiguration(
  z
    .object({ PORT: z.coerce.number().int().positive().default(3000) })
    .transform(({ PORT }) => ({ port: PORT })),
  "app.config",
);
```

`PORT` matches the environment variable name. The schema coerces its string value to a positive integer and uses `3000` when it is missing. The transform exposes the result to application code as `port`.

## Providing it

Register `provideConfiguration(AppConfig)` in the module that owns the settings. This singleton factory provider validates the source and makes the output available under `AppConfig`. The same provider works in a `defineModule` descriptor. The Elysia package also re-exports it.

Save this module as `src/app.module.ts`.

```ts
import { Inject, Injectable, Module, provideConfiguration } from "@aponiajs/common";
import { AppConfig } from "./config.ts";

@Injectable()
class ServerConfigReader {
  constructor(@Inject(AppConfig) readonly config: { port: number }) {}
}

@Module({
  providers: [provideConfiguration(AppConfig), ServerConfigReader],
  exports: [AppConfig],
})
export class AppModule {}
```

This module can inject `AppConfig` into its own services. It also exports `AppConfig`, so an importing module can inject the same value.

### Choosing the source

The provider reads `process.env` by default and validates a shallow copy of the source record. For a test or another explicit source, replace the provider in the example with the following registration.

```ts
provideConfiguration(AppConfig, { source: { PORT: "5000" } });
```

The result is `{ port: 5000 }`. An explicit source replaces the environment record in full.

### Asynchronous dynamic configuration

Use `provideConfigurationAsync` when the source comes from asynchronous work such as a file load or a secrets manager. Its `useFactory` returns the same options accepted by `provideConfiguration`. The optional `inject` list supplies dependencies to the factory in order.

```ts
import { provideConfigurationAsync } from "@aponiajs/common";
import { AppConfig } from "./config.ts";

export const AppConfigProvider = provideConfigurationAsync(AppConfig, {
  useFactory: async () => ({ source: { PORT: await Bun.file("port.txt").text() } }),
});
```

Use `AppConfigProvider` in place of `provideConfiguration(AppConfig)`. With `5000` in `port.txt`, the managed boot awaits the singleton factory and injects `{ port: 5000 }`. The schema still runs synchronously after the source arrives. A failed source load rejects the boot.

## Validation at boot

The managed boot validates each singleton configuration registration once, even when no service injects it. Use dependencies that `provideConfigurationAsync` can resolve at startup. A validation failure prevents the application from listening.

| Code                          | `details`                   | What to check                                                                   |
| ----------------------------- | --------------------------- | ------------------------------------------------------------------------------- |
| `INVALID_CONFIGURATION`       | `{ configuration, reason }` | Check the validator and the result it returns.                                  |
| `INVALID_CONFIGURATION_VALUE` | `{ configuration, issues }` | Use the schema's issue list to locate the rejected input or adjust the default. |

`reason: "not-a-standard-schema"` means the schema lacks a usable `~standard.validate` member or returned a malformed result. The validator must return a value or an issues list. `reason: "asynchronous-validation"` means `validate` returned a Promise or thenable. The loader observes its rejection and reports the configuration error.

With the sample schema, a source of `{ PORT: "abc" }` fails with `INVALID_CONFIGURATION_VALUE`. The schema's issue path identifies `PORT`.

## Visibility

Register the configuration where it is owned. Export the token for consumers and import its module where needed. Each registration in a different module creates a separate singleton and validates independently. To share one validated value, import the module that already exports it. See [Dependency injection](./dependency-injection.md#visibility).

## Reading it back

The entrypoint can retrieve a value that the root module can resolve. The bootstrap below uses the validated port from the preceding `AppModule`.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";
import { AppConfig } from "./config.ts";

const application = await AponiaFactory.create(AppModule, { logger: false });
await application.listen(application.get(AppConfig).port);
```

The root can read its own configuration provider without exporting the token. It can also read a token exported through one of its imports. `MISSING_PROVIDER` means the root cannot reach the token or the application wrapper has no booted container. `AMBIGUOUS_PROVIDER` means imports lead to different providers for the same token. A configuration may resolve for a feature and still fail one of these lookups from the root.

## The value

The container caches the schema's exact output for each singleton. Successive reads share the same reference. The application owns that value, including whether to treat it as mutable. The copy applies only to the input record.

`INVALID_CONFIGURATION_VALUE` carries the schema's issue list. The source record is omitted, but any values a validator includes in its own issues are kept. Configure the validator to keep secrets out of diagnostics.

## Deliberate limits

- Inject the configuration token to read the complete result. For key-based or namespaced reads, use `ConfigService` from `@aponiajs/config`.
- Use a synchronous Standard Schema validator even when the source factory loads data asynchronously.
- Read settings needed to choose the logger or native plugins before calling `AponiaFactory.create()` in the entrypoint. Read the validated `AppConfig` after boot, as the listener example does.

## Documentation

Run the example from the repository root and make both a successful and an invalid boot.

```bash
PORT=5000 bun run example:configuration
PORT=abc bun run example:configuration
```

Stop the first run before starting the second. The first listens on port `5000`. The second refuses startup with `INVALID_CONFIGURATION_VALUE`. See the [configuration example](../../examples/configuration/README.md) for its routes, [@aponiajs/common](../../packages/common/README.md) for the owning package, and the [CLI reference](../tooling/cli.md) for the generated configuration files.
