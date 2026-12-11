# @aponiajs/config

```bash
bun add @aponiajs/config@alpha
```

Configuration module for AponiaJS with `.env` loading, variable expansion, namespaces (`registerAs`), and Standard Schema / TypeBox / custom validation.

## Usage

```ts
import { Controller, Get, Module } from "@aponiajs/common";
import { ConfigModule, ConfigService, registerAs } from "@aponiajs/config";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { z } from "zod";

const databaseConfig = registerAs("database", () => ({
  url: process.env["DATABASE_URL"] ?? "sqlite://local.db",
}));

@Controller("config")
class AppController {
  constructor(private readonly config: ConfigService) {}

  @Get("db")
  readDb() {
    return { url: this.config.getOrThrow<string>("database.url") };
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig],
      validationSchema: z.object({ PORT: z.coerce.number().default(3000) }),
    }),
  ],
  controllers: [AppController],
})
class AppModule {}

const app = await AponiaFactory.create(AppModule);
```

## Reading configuration

Inject `ConfigService` and read values by dot-notation path. A flat key such
as `"PORT"` and a namespaced path such as `"database.url"` both work:

```ts
const port = config.get<number>("PORT", 3000); // fallback when unset
const url = config.getOrThrow<string>("database.url"); // throws when missing
```

`get(path, defaultValue)` returns `defaultValue` when the key resolves to
`undefined`. `getOrThrow(path, defaultValue?)` throws an `AponiaError` with
code `INVALID_CONFIGURATION_VALUE` when neither the key nor the default
produces a value. Lookup checks the merged configuration first (exact key,
then dot-path segments) and falls back to `process.env`. Set `cache: true`
in the module options to memoize `get()` lookups.

A `registerAs` namespace can also be injected directly through its token:

```ts
import { Inject } from "@aponiajs/common";

class DatabaseService {
  constructor(
    @Inject(databaseConfig.KEY)
    private readonly database: { readonly url: string },
  ) {}
}
```

## Options

`ConfigModule.forRoot()` accepts `ConfigModuleOptions`:

| Option             | Default  | Meaning                                                                                                                                                                         |
| ------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isGlobal`         | `false`  | Register `ConfigModule` as a global module.                                                                                                                                     |
| `envFilePath`      | `".env"` | Path, or ordered list of paths, to `.env` files. Missing files are skipped; later files override earlier keys.                                                                  |
| `ignoreEnvFile`    | `false`  | Skip `.env` file loading entirely.                                                                                                                                              |
| `ignoreEnvVars`    | `false`  | Ignore `process.env` variables when merging.                                                                                                                                    |
| `encoding`         | `"utf8"` | Encoding used when reading `.env` files.                                                                                                                                        |
| `expandVariables`  | `false`  | Expand `${VAR}` and `${VAR:-default}` references inside `.env` values.                                                                                                          |
| `skipProcessEnv`   | `false`  | Do not assign parsed `.env` keys onto `process.env`.                                                                                                                            |
| `load`             | `[]`     | Configuration factories (including `registerAs` factories) merged into the configuration. Namespaced factories land under their namespace key; plain factories are merged flat. |
| `validate`         | —        | Custom synchronous function receiving the merged environment record and returning the configuration to use.                                                                     |
| `validationSchema` | —        | Standard Schema (`~standard`, e.g. Zod) or TypeBox schema validating the merged environment record. The validated (and transformed) value becomes the configuration.            |
| `cache`            | `false`  | Memoize `ConfigService.get()` lookups.                                                                                                                                          |

Environment values merge in this order: `.env` file values first, then
`process.env` on top, then `validate` / `validationSchema`, then the `load`
factories. Unless `skipProcessEnv` is set, parsed `.env` keys that are not
already present are also assigned onto `process.env`.

## Async registration

Use `forRootAsync()` when the options themselves come from injected
providers or an asynchronous source:

```ts
@Module({
  imports: [
    ConfigModule.forRootAsync({
      isGlobal: true,
      imports: [SecretsModule],
      inject: [SecretsService],
      useFactory: async (secrets: SecretsService) => ({
        load: [registerAs("database", () => ({ url: await secrets.databaseUrl() }))],
      }),
    }),
  ],
})
class AppModule {}
```

Note that `forRootAsync()` merges `load` factories into the configuration
but does not register their namespace tokens; inject those namespaces
through `ConfigService` paths, or register them with `forFeature()` below.

## Feature configuration

`ConfigModule.forFeature(factory)` registers one partial configuration
factory — typically a `registerAs` namespace — inside a feature module,
without re-registering the root module. It exports the namespace token
(`CONFIGURATION(<namespace>)`, also available as `factory.KEY`) so providers
in that module can inject the namespace object directly:

```ts
@Module({
  imports: [ConfigModule.forFeature(databaseConfig)],
  providers: [DatabaseService],
})
class DatabaseModule {}
```

## Validation failures

Validation runs while the merged configuration is built. When
`validationSchema` rejects the environment, building the configuration
throws an `AponiaError` with code `INVALID_CONFIGURATION_VALUE` and message
`"Environment configuration validation failed."`; the error details carry an
`issues` list with a `message` and `path` per problem. A `validationSchema`
that is neither a Standard Schema nor a TypeBox schema throws
`INVALID_CONFIGURATION` instead. A custom `validate` function may throw its
own error to reject the configuration.

See [Configuration](../../docs/build/configuration.md) for the validated
configuration guide and the
[complete package catalog](../../docs/reference/packages.md) for every
package.
