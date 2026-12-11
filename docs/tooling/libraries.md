# Authoring a Library

When several applications need the same providers, put them in a library and expose the module through one public entrypoint. Use a private workspace library for code shared in one repository. Generate a publishable package when consumers will install it from npm. This guide covers both layouts, the registration contract, and the checks before publishing.

## Workspace project and alias

Run the library generator from the workspace root. If you generated a single application and want a separate `apps/` layout, first follow [Add a workspace application](./cli.md#add-a-workspace-application).

```bash
aponia g library widgets
```

The generator writes `libs/widgets` and adds `libs/*` to the root package's workspaces. It adds the following entry under `projects` in `aponia-cli.json`, so `aponia build widgets` can find the library by name.

```json
{
  "widgets": {
    "type": "library",
    "root": "libs/widgets",
    "entryFile": "index",
    "sourceRoot": "libs/widgets/src",
    "compilerOptions": { "tsConfigPath": "libs/widgets/tsconfig.lib.json" }
  }
}
```

The root `tsconfig.json` maps `@app/widgets` to `libs/widgets/src/index.ts` and adds a wildcard mapping for the library directory. Import from `@app/widgets` to consume the private library's public entrypoint directly from source. Set `defaultLibraryPrefix` in `aponia-cli.json` or pass `--prefix` to choose another alias prefix. Run `aponia build widgets` when you want to build the package with Vite+.

For a package that applications will install by name, generate a publishable library. With `--scope acme`, the package is named `@acme/widgets`. The generator adds a `workspace:*` dependency to the selected application's manifest. Use `--project` to choose the application in a workspace with multiple apps. The package export points to `dist/`, so run `aponia build widgets` before importing `@acme/widgets`.

```bash
aponia g library widgets --publish --scope acme
```

Use this command in place of the private library command, with a free `libs/widgets` destination. To create the publishable package outside a workspace, run `aponia library new widgets --scope acme` from a parent directory. It creates `widgets/` and uses published AponiaJS packages. For a plugin, use `aponia g plugin widgets --publish --scope acme` in a workspace or `aponia library new widgets --kind plugin --scope acme` outside it.

## What the generator creates

The generator gives the package one public barrel and two test lanes. Use the generated files to decide which tokens consumers can import and which behavior your tests must verify.

| File or directory                    | Responsibility                                                                                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`                       | Package name, scripts, dependency declarations, and publish settings.                                                                 |
| `src/index.ts`                       | Public exports.                                                                                                                       |
| `src/<name>.module.ts`               | The module class and its `forRoot` and `forRootAsync` methods.                                                                        |
| `src/<name>.service.ts`              | The injectable service.                                                                                                               |
| `src/<name>.constants.ts`            | The exported options token.                                                                                                           |
| `src/<name>.types.ts`                | The options and factory contracts emitted by the current generator.                                                                   |
| `tests/*.test.ts`                    | Bun tests.                                                                                                                            |
| `tests-vp/*.conformance.ts`          | Vite+ conformance tests.                                                                                                              |
| `aponia.library.json`                | The machine-readable library contract.                                                                                                |
| `README.md`, `AGENTS.md`, `llms.txt` | Usage and agent guidance.                                                                                                             |
| `tsconfig*.json`, `vite.config.ts`   | Build and test settings. The workspace form extends the root configuration through `tsconfig.lib.json`, which Vite+ uses for packing. |

The private scaffold sets `private: true`. Applications reach its source through the workspace alias. The publishable form adds `exports`, `files`, and `publishConfig.access: "public"`. It sets `sideEffects: false`, includes the `aponiajs` and `aponia-library` keywords, and declares `@aponiajs/common` as a peer. Leave `postinstall` out of the package manifest.

The generated tests compile the module with `compileRootModule` and use `createContainer` to resolve the service. The plugin scaffold also checks its controller and policy. These tests exercise the neutral contributions without opening an HTTP server. The in-repository layout and test policies are covered by [Architecture and style](../build/architecture-and-style.md).

## The registration standard

A library consumer needs a way to supply configuration when importing the module. `forRoot` takes literal options. `forRootAsync` lets an options factory read providers from imported modules. Both return a `DynamicModule` for the application's `imports`. This example uses the package generated as `@acme/widgets`. For the private workspace form, import `WidgetsModule` through `@app/widgets`. `ConfigModule` and `ConfigService` here represent an application module and its exported provider. The provider supplies the `greeting` field.

```ts
import { Module } from "@aponiajs/common";
import { WidgetsModule } from "@acme/widgets";
import { ConfigModule, ConfigService } from "./config.module.ts";

@Module({ imports: [WidgetsModule.forRoot({ greeting: "Hi" })] })
export class AppModule {}

@Module({
  imports: [
    WidgetsModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config) => ({ greeting: (config as ConfigService).greeting }),
    }),
  ],
})
export class AsyncAppModule {}
```

With `AppModule`, the service's `greet()` method returns `Hi`. With `AsyncAppModule`, it returns the greeting supplied by `ConfigService`. The generated scaffold types injected arguments as `unknown`, so the example narrows the argument to its declared injection token's type. Its `useFactory` is synchronous. If the library needs Promise-returning factories, use the framework's shared configurable module wiring described below.

For a configurable framework package, use `ConfigurableModuleBuilder` in `<name>.module-definition.ts`. Export `ConfigurableModuleClass`, `MODULE_OPTIONS_TOKEN`, `OPTIONS_TYPE`, and `ASYNC_OPTIONS_TYPE` from that file. Have the module extend the generated class and delegate `forRoot` and `forRootAsync` to its generated methods. Treat `isGlobal` or `global` as a definition-shaping extra. It belongs on the module definition and stays outside the injected options.

The shared `moduleOptionsProviders` helper in `@aponiajs/common` handles `useFactory`, `useClass`, and `useExisting`. It awaits the result of a Promise-returning factory before validating the resolved options. Reuse that implementation for the framework's async registration contract. Provide and export the options token when consumers need to inspect the resolved value. See [Configurable modules](../build/dependency-injection.md#configurable-modules).

Existing framework packages may carry `register` and `registerAsync` as deprecated compatibility aliases for `forRoot` and `forRootAsync`. Generated packages expose `forRoot` and `forRootAsync`. If options determine which providers the framework must register, document the limit in the package guide. A package that cannot support `forRootAsync` must refuse it by name. Examples include some configuration-token registrations and registrations that choose between `jwt` and `oidc` provider sets.

For an in-repository library that mirrors a Nest package, name the upstream package and document the behavior that callers can rely on.

| Aponia library            | Nest counterpart or source of conventions                                       |
| ------------------------- | ------------------------------------------------------------------------------- |
| `cache`                   | `@nestjs/cache-manager`                                                         |
| `cron`                    | `@nestjs/schedule`                                                              |
| `events`                  | `@nestjs/event-emitter`                                                         |
| `http`                    | `@nestjs/http-client`                                                           |
| `auth`                    | `@nestjs/authentication` and `@nestjs/authorization` where the features overlap |
| `database`                | `@nestjs/drizzle` for the database boundary                                     |
| `queue`                   | `@nestjs/bullmq` for naming conventions                                         |
| `rate-limit`              | `@nestjs/throttler`                                                             |
| `microservices`           | `@nestjs/microservices`                                                         |
| `view`, `compiler`, `mcp` | Aponia extensions that use the same registration conventions                    |

Some libraries also expose classes or tokens patterned after those packages. Document the scope next to the public surface.

- `cron` exposes `Cron`, `Interval`, `Timeout`, `SchedulerRegistry`, and the `cronJobs`, `intervals`, and `timeouts` switches. Locking is local unless an application supplies a distributed lock. [Cron](../../packages/cron/README.md)
- `auth` exposes `@CurrentUser()` and `@CurrentSession()`. The default global guard is `AuthGuard` under `APP_GUARD`. Set `globalGuard: false` to omit it. [Auth](../../packages/auth/README.md)
- `http` uses `forRoot` for application-wide defaults and `register` to create a client. It exports `getHttpClientToken`, `@InjectHttpClient`, and `HttpClientInterceptor`. Clients expose a response-size-bounded request API. [HTTP](../../packages/http/README.md)
- `queue` exposes `@Processor`, `WorkerHost`, `@InjectQueue`, `JOB_REF`, and `getQueueToken`. A processor name selects the job name, and `AponiaQueue_<name>` identifies an injection token. The bundled worker runs in process. [Queue](../../packages/queue/README.md)

## Plugin packages

Use a plugin package when the library needs to contribute routes or shared request-path behavior. The plugin uses the same package scaffold and `DynamicModule` registration methods. It adds `src/<name>.controller.ts` and `src/<name>.policy.ts`. The module registers its controller, service, and options, builds the `HttpPolicy` from those options, and calls `requirePlatformCapabilities("<name>", ["http"])`.

A plugin declares capabilities through providers. Keep platform imports, a `platforms` allowlist, and per-runtime adapter directories out of the plugin. If a platform lacks a required capability, boot fails with `UNSUPPORTED_PLATFORM_FEATURE` and names the package, capability, and platform. For a native mount, use a separate library of kind `adapter`.

The standard plugin shape supports one registration per application. The keyed example in the plugin guide explains the two errors that matter when a consumer registers twice. [Authoring a plugin package](./plugin-packages.md#identity-and-one-registration-per-application)

## The library contract

A consumer can inspect `aponia.library.json` to see what the package provides without executing its code. This example describes the publishable `widgets` module and records the framework release it was generated against.

```json
{
  "contractVersion": 1,
  "name": "@acme/widgets",
  "kind": "module",
  "framework": { "aponia": "2.0.0-alpha.0", "bun": ">=1.4.4" },
  "entrypoints": [{ "subpath": ".", "module": "./dist/index.mjs", "types": "./dist/index.d.mts" }],
  "provides": [
    { "kind": "module", "token": "WidgetsModule" },
    { "kind": "provider", "token": "WidgetsService" },
    { "kind": "provider", "token": "WIDGETS_OPTIONS" }
  ],
  "requires": [],
  "security": { "network": false, "filesystem": false, "postinstall": false, "permissions": [] }
}
```

Use `module`, `plugin`, `adapter`, or `utility` for `kind`. Keep `name` aligned with `package.json`. Update `provides` and `src/index.ts` together so the checker can identify the tokens named by the manifest.

Module, plugin, and utility source must use platform-neutral imports. Keep runtime imports in an `adapter` library and declare the runtime in `peerDependencies` or `devDependencies`. The checker reports platform runtime packages in `dependencies`, including `@aponiajs/platform-elysia`, `elysia`, `hono`, and `h3`. See [Platform Parity](../platforms/platform-parity.md) for the capability contract.

## Checking a library

Before publishing, run the read-only library check from the workspace root. An omitted path selects the current directory.

```bash
aponia library check libs/widgets --publish
```

On success, look for `Library is valid:` followed by the resolved path. On failure, the CLI lists issues and exits with code `1`. Add `--json` to read `ok`, `directory`, and `issues` from one result.

The checker reads both manifests and the public barrel, checks the registration methods and source boundaries for the declared kind, and looks for the two test directories and required documentation. The package checks include a `.` export and a `files` array with `dist`, `llms.txt`, and `aponia.library.json`. The private scaffold uses an alias to source, so its initial manifest needs those fields before it can pass the same check.

`--publish` also checks for a non-private package, public access, the `aponiajs` and `aponia-library` npm keywords, and a license. It validates the format of a stated version. The generated publishable package uses an `@aponiajs/common` peer dependency. The checker accepts the framework dependency in `dependencies` or `peerDependencies`. The check reads the package surface. Run the tests separately to exercise behavior.

## Catalog

Use `aponia library search <query>` to find packages by name, kind, description, or tag. The CLI ships a curated catalog whose `official` entries name published workspace packages. `scripts/library-catalog.spec.ts` checks that relationship.

Pass `--remote` to include npm results tagged `aponia-library`. The CLI marks those entries `unverified`. Use `--json` when a tool needs the result entries as data.

## Publishing

A publishable library declares `dist`, `llms.txt`, and `aponia.library.json` in `files`, plus the metadata files npm includes by default. Use `@aponiajs/common` for the framework contract. Keep `@aponiajs/cli` out of runtime dependencies.

From the package directory, run `bun test` and `bun run test:vite-plus`. Then run the publish preview from the workspace root.

```bash
aponia library publish libs/widgets
```

The command checks the publishable surface, runs `bun run build`, and runs `npm pack --dry-run`. On success, it prints `Library is ready to publish.` with the exact command. When you are ready to publish, add `--yes`. This runs `npm publish --access public`. Pass `--tag <tag>` to select an npm distribution tag. For a standalone package, run the same commands from that package's root without the `libs/widgets` argument.

## Documentation

- [Aponia CLI](./cli.md#libraries) and [CLI package](../../packages/cli/README.md)
- [Authoring a plugin package](./plugin-packages.md)
- [Architecture and style](../build/architecture-and-style.md)
