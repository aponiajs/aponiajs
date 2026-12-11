# Authoring a Plugin Package

When several applications need the same routes, response policy, or request observation, package that behavior in a module they can import. An Aponia plugin contributes providers, controllers, `HttpPolicy` transforms, request lifecycle hooks, and capability requirements. This guide covers how to build and test that module. See [Platform Parity](../platforms/platform-parity.md) for what each platform can run.

## The contract

The application's `imports` contains the `DynamicModule` returned by the plugin's registration. For an in-repository package, follow the rules below. `scripts/plugin-standard.spec.ts` checks the source boundaries. The test lanes cover the registration and the running application. If a package needs an exception, document the reason in its `AGENTS.md`.

| Rule | What the package must do                                                                                                                                                                                                                                                                                                              | Evidence                                            |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| P1   | Use `forRoot(options?)` as the canonical registration. An existing deprecated `register(options?)` alias delegates to it. A generated package exposes `forRoot` and `forRootAsync`.                                                                                                                                                   | Static guard and package tests.                     |
| P2   | For plain options, support `forRootAsync(options: ModuleAsyncOptions<TOptions>)` with `useFactory`, `useClass`, and `useExisting`. Await the factory before applying the same validation as `forRoot`. A module that registers a `ConfigurationToken` can omit `forRootAsync` because the container resolves and validates the token. | Package tests.                                      |
| P3   | Reject malformed literal options at registration with an `AponiaError`, a closed code, and a frozen `details.issues` list naming the fields. Report the same issues when the asynchronous options provider resolves.                                                                                                                  | Failure tests per package.                          |
| P4   | Follow the repository source layout. Expose one `src/index.ts`. Use module, service, controller, and policy suffixes for implementation files. Keep type-only contracts under the owner's `interfaces/` directory and use `*.constants.ts` for values shared across runtime and type modules.                                         | `scripts/source-layout.spec.ts`.                    |
| P5   | Declare providers, controllers, `HttpPolicy`, `RequestLifecycleHook`, and capability requirements through neutral contracts. Use `requirePlatformCapabilities` to name required capabilities. Keep platform allowlists and per-runtime `adapters/` directories out of the package.                                                    | `scripts/plugin-standard.spec.ts`.                  |
| P6   | Close any timer, socket, connection, or bounded store the module owns through `onModuleDestroy` or `onApplicationShutdown`. Teardown must be idempotent.                                                                                                                                                                              | Lifecycle tests per package.                        |
| P7   | Keep mutable registration state on the registration's providers. Module-level state would be shared across registrations.                                                                                                                                                                                                             | Review and the source-layout guard.                 |
| P8   | Show `forRoot` and `AponiaFactory.create` in the package README. Ship `llms.txt` and cover the public contract in both test lanes.                                                                                                                                                                                                    | `scripts/documentation.spec.ts` and the test lanes. |

The generated scaffold is a starting point. Its options factory is synchronous. Use the [registration standard](./libraries.md#the-registration-standard) to implement the full async contract for an in-repository package.

### What a registration returns

`dynamicModule` returns a frozen `DynamicModule` whose `module` is the class. By default, the helper uses the class name for the `id` and creates a fresh `instanceId` for each registration. Supply an explicit `instanceId` if registrations sharing a key must collide.

Keep the same options token for `forRoot` and `forRootAsync`. That lets the rest of the providers consume options through the same dependency in either case. Export the options token when consumers can read the resolved value. Export a store token when the store is a supported extension point.

### Diagnostics

Name the invalid field and the rule it broke. An invalid rate limit can produce this message.

```text
The rate-limit registration is invalid: limit must be a positive integer.
```

Application code can check the stable `INVALID_RATE_LIMIT` code and read the frozen `details.issues` array. In package documentation, name the error code so callers can handle it without matching the prose. [Rate limiting](../../packages/rate-limit/README.md)

### Conformance kit

Use the helpers from `@aponiajs/testing` to check registration structure in the Bun lane. Each returns a frozen list of issues. An empty list means the helper found none.

| Check                          | What it checks                                                                                     |
| ------------------------------ | -------------------------------------------------------------------------------------------------- |
| `pluginRegistrationIssues`     | The module exposes `forRoot` and, unless it declares a reason to omit it, `forRootAsync`.          |
| `dynamicModuleIssues`          | The result names the module class, is frozen, and carries an id and instance identity.             |
| `registrationIsolationIssues`  | The registrations supplied to the check keep distinct definitions and identities.                  |
| `optionsTokenIssues`           | The registration provides and exports its options token where required.                            |
| `asyncRegistrationShapeIssues` | Each factory, class, and existing-provider form creates a dynamic module with an options provider. |
| `teardownIssues`               | The close callback resolves both times.                                                            |

Also boot the real module through `AponiaFactory.create`. Assert that the options token resolves, a Promise factory finishes before validation, `useClass` and `useExisting` work, and resources stop exactly once across two calls to `application.close()`. Test an actual response for a route or request policy.

## Generate the package

For a plugin that lives in a workspace, run `aponia g plugin <name>` from the workspace root. To start a standalone publishable plugin, run the following commands from a parent directory.

```bash
aponia library new widgets --kind plugin --scope acme
cd widgets
aponia library check . --publish
bun test
```

The check should report `Library is valid:` followed by the package directory. The Bun tests resolve the widget service and controller and verify that the policy puts the configured greeting in the `x-widgets` response header.

The plugin generator shares the public barrel, test lanes, manifest, and `forRoot` and `forRootAsync` registration with the library generator. The plugin adds a controller and policy to the source layout.

```text
src/
|-- index.ts
|-- widgets.constants.ts
|-- widgets.controller.ts
|-- widgets.module.ts
|-- widgets.policy.ts
|-- widgets.service.ts
`-- widgets.types.ts
```

The generated module registers the options, service, and controller. It uses `provideHttpPolicyAsync` to build the policy from the options and declares `requirePlatformCapabilities("widgets", ["http"])`. Its source depends on the shared Aponia contracts. If the feature needs a native mount, place that mount in a separate library of kind `adapter`. See [Authoring a Library](./libraries.md) for the rest of the scaffold and the publish workflow.

## What an adapter is worth

An application can mount a native Elysia plugin with `definePlugin`, `PluginModule.registerAsync`, or the factory's `plugins` option. Before publishing an adapter library, identify the behavior it will add for importers. [Native Elysia Plugins](../platforms/native-plugins.md)

- **Module graph participation.** The application names a module registration in `imports`. It can read exported providers with `application.get`. The registration appears in `inspectAponiaApplication`, and startup reports it under `InstanceLoader`. A plugin passed to the factory's `plugins` option mounts outside `compileRootModule`, inspection, and generated module artifacts.
- **Validated options.** A configuration declaration gives a malformed value a stable code and an issue list. Validate the declaration before the native plugin uses the value. [Configuration](../build/configuration.md)

If the application only needs to mount the plugin, it can use one of the native entrypoints directly. Publish an adapter when consumers need the module registration or its option validation and document exactly what that registration provides.

## Standard plugin authoring builders

Choose a builder based on what the application needs to run. These builders from `@aponiajs/common` return providers that belong in the registration.

| Builder                                  | Use it to                                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `provideHttpPolicy(name, handler)`       | Register a policy whose `onRequest` may answer early and whose `onResponse` may transform the response. |
| `provideHttpPolicies(...policies)`       | Register several policies in the same module.                                                           |
| `provideHttpPolicyAsync(deps, factory)`  | Build a policy once from a validated value or an injected service.                                      |
| `provideRequestLifecycleHook(hook)`      | Observe requests, responses, and errors through `onRequest`, `onResponse`, and `onError`.               |
| `requirePlatformCapabilities(key, caps)` | State which request-path capabilities the package requires.                                             |

If the platform lacks a required capability, boot fails with `UNSUPPORTED_PLATFORM_FEATURE`. The error identifies the package, capability, and platform. Use capabilities to describe what the registration needs. [Capability contract](../platforms/platform-parity.md#the-capability-contract)

## The smallest complete registration

Use a controller for the route and a policy for the shared request behavior. In this example, `WidgetsModuleOptions` supplies a `ConfigurationToken` through `configuration` and an optional registration `key`. `WidgetsController` supplies the routes. `buildWidgetsPolicy` accepts the resolved configuration and returns an `HttpPolicy`. The same registration provides the configuration, builds the policy, and exports the token for consumers that need it.

```ts
// packages/widgets/src/widgets.module.ts
import {
  Module,
  dynamicModule,
  provideConfiguration,
  provideHttpPolicyAsync,
  requirePlatformCapabilities,
  type DynamicModule,
} from "@aponiajs/common";
import { WidgetsController } from "./widgets.controller.ts";
import { buildWidgetsPolicy } from "./widgets.policy.ts";
import type { WidgetsModuleOptions } from "./interfaces/widgets.interface.ts";

@Module({})
export class WidgetsModule {
  static forRoot(options: WidgetsModuleOptions): DynamicModule {
    const key = options.key ?? "widgets";

    return dynamicModule({
      module: WidgetsModule,
      id: `WidgetsModule[${key}]`,
      instanceId: Symbol.for(`aponia.widgets:${key}`),
      providers: [
        provideConfiguration(options.configuration),
        provideHttpPolicyAsync([options.configuration], (value) => buildWidgetsPolicy(value)),
        requirePlatformCapabilities("widgets", ["http"]),
      ],
      controllers: [WidgetsController],
      exports: [options.configuration],
    });
  }
}
```

The application defines `WidgetsConfig` in `config.ts` and passes it to the published module. On a platform with the `http` capability, boot can resolve the configuration before building the policy and mounting the controller.

```ts
import { Module } from "@aponiajs/common";
import { WidgetsModule } from "@examplejs/widgets";
import { WidgetsConfig } from "./config.ts";

const widgets = WidgetsModule.forRoot({ configuration: WidgetsConfig });

@Module({ imports: [widgets] })
export class AppModule {}
```

`@aponiajs/cors` uses the same configuration-token pattern. Its module validates the declared policy and its tests boot the real application. [CORS package](../../packages/cors/README.md)

## Identity and one registration per application

For the keyed registration above, `instanceId` comes from `Symbol.for` with a package prefix and the registration key. Using the same key twice produces `DUPLICATE_MODULE` at boot. Omitting the key twice has the same result because both registrations use `widgets`.

Use one registration per application when exposing the same public tokens. Two distinct keys can create two graph nodes. If both nodes export the same service class or configuration token, a root lookup that sees both exports fails with `AMBIGUOUS_PROVIDER`. An import can resolve a token only when its visible providers agree. [Provider visibility](../build/dependency-injection.md#visibility)

State the one-registration limit in the package README. Pin `DUPLICATE_MODULE` in tests for shared keys. When the registration accepts different keys, test `AMBIGUOUS_PROVIDER` for a lookup of a token both export.

## Stopping is a provider hook

If your module creates work that outlives a request, give an owning provider responsibility for stopping it. Use `onModuleDestroy` or `onApplicationShutdown` and make the hook safe to call more than once.

`application.close()` runs `beforeApplicationShutdown`, stops the native server if one exists, then runs `onModuleDestroy` and `onApplicationShutdown`. The provider hooks also run for an application that only handles requests through `application.handle()`, such as a test or serverless handler. Cron's shutdown hook calls `stop()` on its jobs and releases the handles, so a repeated close has nothing left to stop. [Lifecycle](../build/lifecycle.md)

## What a build can read

If a consumer imports a plugin registration, set expectations about generated module descriptors. `aponia build` can read named declarations from the configured source root. A call to `WidgetsModule.forRoot({ ... })` creates a `DynamicModule` at runtime, and the build records it when its options are a literal: the generated module replays the call, whether it appears inline or held in an exported `const`. The build reports `DECLINED module <Name>: …` with a `DYNAMIC_*` reason code when it cannot record the registration — options built from a variable, or an async registration with no arm — or when the call is spread into `imports`. A class imported from an installed package is also outside the build's source boundary. See [Dynamic module descriptors](./dynamic-module-descriptors.md).

If the artifact lacks the application root, bootstrap lowers the full graph from decorator metadata and mounts the plugin. The CLI reference explains how the build writes the remaining records or clears an old artifact. [Module descriptors](./cli.md#module-descriptors)

A consumer who needs a root eligible for generated descriptors can pass a raw native Elysia plugin through the factory's `plugins` option. That mount has no module `imports` entry. Module-provided validation, `compileRootModule`, and `inspectAponiaApplication` do not apply to it. [The `plugins` option](../platforms/native-plugins.md#the-plugins-option)

## The build configuration

If your workspace tests map `@aponiajs/*` to other packages' source files, keep those mappings out of the configuration Vite+ uses to pack and emit declarations. Use a separate `tsconfig.build.json` without `compilerOptions.paths`. Point `pack.tsconfig` at it, as in this example.

```ts
// vite.config.ts
import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    alias: {
      "@aponiajs/common": new URL("../common/src/index.ts", import.meta.url).pathname,
      "@aponiajs/core": new URL("../core/src/index.ts", import.meta.url).pathname,
    },
    globals: true,
    include: ["test/**/*.conformance.ts"],
  },
  pack: {
    tsconfig: "tsconfig.build.json",
    dts: true,
    exports: true,
    deps: {
      neverBundle: ["@aponiajs/common", "@aponiajs/core"],
    },
  },
  lint: { options: { typeAware: true, typeCheck: true } },
  fmt: {},
});
```

The test aliases still resolve workspace source files. The `pack` and declaration steps resolve package imports from the build configuration. If the declaration emitter sees the workspace `paths`, it can follow them into another package and write `.d.ts` files beside its sources. The source-layout guard rejects those files.

## Stating the boundary

An adapter README opens with `## Use it`. Show the module registration, a service or route where applicable, and the factory boot. End with `## Native escape hatch`. In that section, name the engine, tell readers how to install and mount the raw plugin directly, and explain which options or behavior require it. Include a shorter version in `llms.txt` so readers of the agent guidance see the same contract.

## Adding a package to this repository

When adding a workspace package to the framework itself, update the shared release and documentation surfaces with the package. The table covers the touch points used by the package catalog, build, and release checks. Follow the complete [workspace parity rules](../../RULES.md#workspace-parity-and-guard-matrix) for new published packages and exports.

| File or directory                      | Change                                                                                                                                        |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/<name>/`                     | Add the manifest, `src/`, tests, README, `llms.txt`, and `AGENTS.md` with its guide aliases.                                                  |
| Root `package.json`                    | Include the package in `version:bump` and `release:dry-run`.                                                                                  |
| `scripts/workspace-versions.ts`        | Add it to `versionedPackageFiles` and `versionedWorkspacePaths`.                                                                              |
| Root `AGENTS.md`                       | Add the package and its owner guide to the relevant tables.                                                                                   |
| `docs/reference/packages.md`           | Update the catalog, package entry, and counts.                                                                                                |
| `docs/operations/releasing.md`         | Update the dependency-ordered publish list and counts.                                                                                        |
| `docs/build/architecture-and-style.md` | Update the package-boundary table.                                                                                                            |
| `scripts/agent-guides.spec.ts`         | Add the package to `guideDirectories`.                                                                                                        |
| `scripts/source-layout.spec.ts`        | Record its source layout and owner directories.                                                                                               |
| `scripts/pack.ts`                      | Nothing for a normal package: it reads the publishable list from `scripts/packages.ts`, and the publish and canary workflows pack through it. |

Expose one public barrel at `src/index.ts`. Keep implementations and their type-only contracts in the owning domain, such as `module/` or `scheduler/`. Set `experimentalDecorators` and `emitDecoratorMetadata` in the package `tsconfig.json`. Pin any runtime peer to the exact version used elsewhere in the workspace.

The root `workspaces` glob already discovers `packages/*`. `scripts/package-llms.spec.ts`, `scripts/coverage-gate.ts`, and root `bun run --workspaces` scripts discover workspace packages from that inventory.

## In this repository

Use `@aponiajs/cors` and `@aponiajs/compression` as references for neutral policies. The CORS Bun tests boot an actual module with `AponiaFactory.create` and inspect responses from `application.handle`. They check the header for an allowed origin, its absence for a denied origin, a preflight answered before a route, and a failed boot with `INVALID_CONFIGURATION_VALUE`. The Vite+ lane checks the response contract and the public types.

From the repository root, run `bun test packages/cors/src/module/cors-module.spec.ts` to see the Bun cases. Use the [CORS package README](../../packages/cors/README.md) and [package guide](../../packages/cors/AGENTS.md) together when adding your own package.

[Platform Parity](../platforms/platform-parity.md) · [Configuration](../build/configuration.md) · [Lifecycle](../build/lifecycle.md) · [Introspection](../platforms/introspection.md) · [Published packages](../reference/packages.md)
