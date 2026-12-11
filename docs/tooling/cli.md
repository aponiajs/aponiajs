# Aponia CLI

Use `aponia` to start an application, generate a feature, or build a project that already has an `aponia-cli.json`. This reference covers command options, the files each generator changes, and the output to check before you continue.

## Install

Install the published CLI globally with Bun. Then run `aponia --version` to check that your shell can find the command and to see which release will generate your files.

```bash
bun add --global @aponiajs/cli
aponia --version
```

The package is [`@aponiajs/cli`](https://www.npmjs.com/package/@aponiajs/cli). To create a project without a global install, run `bun create aponia my-api`. That entrypoint comes from [`create-aponia`](https://www.npmjs.com/package/create-aponia) and calls the same project generator.

## Design reference

If you have used the Nest CLI, the commands `new` (`n`) and `generate` (`g`) follow the same naming conventions. A **schematic** defines which files a generator creates and how it registers the new declaration. The built-in catalog includes the Nest schematics and adds Aponia's `plugin` and `mcp` schematics. With `generate`, `--collection` selects a package's `collection.json`. To start from an empty directory, see [Create an application](#create-an-application).

A starter has a source root and a small entrypoint. As it grows, a workspace can hold applications in `apps/<name>` and libraries in `libs/<name>`. Project metadata lives in the Nest-shaped `aponia-cli.json`.

Aponia defaults to Bun with `.ts` imports and `bun test`. The `esm` and `cjs` template sets use the matching Nest conventions for module resolution and test runners. See [Create an application](#create-an-application) for the combinations.

For Nest conventions, see the [CLI overview](https://docs.nestjs.com/cli/overview), [commands](https://docs.nestjs.com/cli/usages), [workspaces](https://docs.nestjs.com/cli/workspaces), [first steps](https://docs.nestjs.com/first-steps), [modules](https://docs.nestjs.com/modules), and [controllers](https://docs.nestjs.com/controllers).

## Commands

| Command                                                      | Use it to                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `aponia new <name> [options]` or `aponia n`                  | Create an application. See [Create an application](#create-an-application).     |
| `aponia generate <schematic> <name> [options]` or `aponia g` | Add a declaration or project. See [Generate](#generate).                        |
| `aponia update [options]`                                    | Align the project's Aponia dependencies with the installed CLI release.         |
| `aponia build [project] [options]`                           | Build the default or named project. See [Build](#build).                        |
| `aponia check [path] [options]`                              | Audit source for safety findings. See [Check](#check).                          |
| `aponia start [app\|entry] [options]`                        | Run a configured application or an entry file.                                  |
| `aponia dev [entry] [options]`                               | Watch an entry file with Bun.                                                   |
| `aponia info [options]`                                      | Inspect the project and local toolchain.                                        |
| `aponia add <package> [options]`                             | Apply a package's installation schematic.                                       |
| `aponia library <action> [options]`                          | Generate, check, publish, or search for a package. See [Libraries](#libraries). |
| `aponia manifest` or `aponia agent init [options]`           | Read the [manifest](#manifest) or install [agent guidance](#agent).             |
| `aponia help` or `aponia version`                            | Print usage or the CLI release.                                                 |

Use `aponia dev` when you want Bun to restart a source file on edits. It defaults to `src/main.ts`, runs `bun --watch <entry>`, inherits the terminal, and returns Bun's exit code. This command runs the entrypoint directly, so use `aponia start` for project selection through `aponia-cli.json`. Pass `--no-update-check` to skip the background update and advisory checks. While the server runs, `aponia dev` also watches sources with the compiler engine and reports safety findings as files change; it never stops the server for a finding. Pass `--no-check` to run without the watch. See [Check](#check).

`aponia start` runs the configured project's entrypoint once by default. A positional argument that matches a project name selects that project. Other positional arguments name an entry file. Use `--project <name>` to select a project explicitly, `--path` to name an explicit file, and `--config` to select a configuration file. The executable defaults to the configured `exec` or `bun`. Override it with `--exec`. With Bun, `--watch` restarts on edits and `--debug` enables the inspector. `--prod` resolves an extensionless entry name to `dist/<entry>.js`.

`aponia update` (also `aponia upgrade` or `aponia g upgrade`) rewrites the project's `@aponiajs/*` dependency versions to the running CLI release. It installs by default. Use `--skip-install` to stop after editing the manifests or `--dry-run` to preview the changes. If you pass `--tag`, it must match the channel of that release. `aponia upgrade --to 2` runs the v2 codemods after the dependency bump: lifetime imports move from `@aponiajs/compiler` to `@aponiajs/lifetimes`, `register`/`registerAsync` become `forRoot`/`forRootAsync`, and the `version:promote` script becomes `version:patch`. The command then prints the manual steps no codemod can apply. See [Migrating to v2](../operations/migrating-to-v2.md).

`aponia add <package>` resolves a locally available collection and runs the first available schematic among `ng-add`, `nest-add`, and `add`. It then runs `bun install`. Use `--skip-install` to apply only the schematic. `--dry-run` prints the file plan without applying it. If the package has no collection or add schematic, the CLI prints an error and exits with code `1`.

`aponia info` reports the CLI, framework, Bun, workspace, project, lockfile, Vite+, and Git details. Use `--json` to read a single object from a script. The `start` and `info` commands both accept `--cwd <dir>` to select the project directory.

## Configuration

For project-wide defaults, edit `aponia-cli.json`. In this example, `sourceRoot` and `entryFile` select `src/main.ts`, and `generateOptions.spec` enables generated spec files.

```json
{
  "collection": "@aponiajs/schematics",
  "sourceRoot": "src",
  "entryFile": "main",
  "language": "ts",
  "generateOptions": { "spec": true },
  "compilerOptions": { "deleteOutDir": true }
}
```

| Scope             | Fields                                                                                                                                                                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace         | `language`, `collection`, `root`, `sourceRoot`, `entryFile`, `exec`, `monorepo`, `compilerOptions`, `generateOptions`, `projects`, `defaultLibraryPrefix`                                                                        |
| Project           | `type`, `root`, `entryFile`, `exec`, `sourceRoot`, `compilerOptions`, `generateOptions`                                                                                                                                          |
| `compilerOptions` | `tsConfigPath`, `webpack` (deprecated), `webpackConfigPath` (deprecated), `plugins`, `assets`, `deleteOutDir`, `allowOutsidePaths`, `manualRestart`, `builder`, `emitDeclarations`, `bundleDependencies`, `includeLibraryAssets` |
| `generateOptions` | `spec`, `flat`, `specFileSuffix`, `baseDir`                                                                                                                                                                                      |

In a workspace, `root` points to the default application. Set `defaultLibraryPrefix` to choose how applications import workspace libraries. A library's `--prefix` overrides it.

The CLI supplies `language: "ts"`, `sourceRoot: "src"`, `entryFile: "main"`, `projects: {}`, and `monorepo: false` by default. Compiler defaults include the `tsc` builder, `webpack: false`, empty `plugins` and `assets`, and `manualRestart: false`. The default collection is `@aponiajs/schematics` and the default executable is `bun`.

The CLI reads a legacy `aponia.json` as a fallback and normalizes `language: "typescript"` to `"ts"`. Each legacy spelling produces a warning. The CLI drops the legacy `platform` key. Choose the runtime adapter in your application's entrypoint.

The CLI accepts `tsc` and `swc` as builder names. The project's build script determines how to handle the selection. If the configuration selects `webpack` or `rspack`, the CLI prints the supported builders and exits with code `1`.

## Generate

Run `aponia generate` in the application or workspace root to add a declaration. Use `--dry-run` to see the `CREATE` and `UPDATE` lines before applying them. The CLI applies the chosen schematic and, for declarations owned by a module, updates that module's metadata.

| Schematic       | Alias     | Output                              |
| --------------- | --------- | ----------------------------------- |
| `application`   | —         | application starter                 |
| `app`           | `sub-app` | workspace application               |
| `library`       | `lib`     | workspace library                   |
| `configuration` | `config`  | `aponia-cli.json`                   |
| `upgrade`       | `update`  | update the Aponia packages          |
| `mcp`           | `mcp`     | Model Context Protocol tools module |
| `plugin`        | `pl`      | workspace plugin                    |
| `class`         | `cl`      | plain class                         |
| `controller`    | `co`      | HTTP controller                     |
| `decorator`     | `d`       | custom decorator                    |
| `filter`        | `f`       | exception filter                    |
| `gateway`       | `ga`      | WebSocket gateway                   |
| `guard`         | `gu`      | request guard                       |
| `interface`     | `itf`     | TypeScript interface                |
| `interceptor`   | `itc`     | request interceptor                 |
| `middleware`    | `mi`      | route middleware                    |
| `module`        | `mo`      | Aponia module                       |
| `pipe`          | `pi`      | parameter pipe                      |
| `provider`      | `pr`      | injectable provider                 |
| `resolver`      | `r`       | GraphQL resolver                    |
| `resource`      | `res`     | complete resource                   |
| `service`       | `s`       | injectable service                  |

Use `controller` or its aliases `co`, `router`, `route`, and `routes` to generate the class that owns HTTP routes. The built-in catalog excludes `enum`, `test`, and `dto` as individual schematics. Use `aponia g configuration` to generate CLI configuration without naming a declaration.

### Component options

| Option                          | Effect                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------- |
| `--dry-run`, `-d`               | Print planned changes without applying them.                                     |
| `--flat` or `--no-flat`         | Control whether to create a directory for the component.                         |
| `--spec` or `--no-spec`         | Enable or omit generated specs.                                                  |
| `--spec-file-suffix <name>`     | Set the suffix before the file extension. Defaults to `spec`.                    |
| `--skip-import`                 | Create files without updating a module.                                          |
| `--module <name>`               | Select the module to update.                                                     |
| `--project <name>`, `-p <name>` | Select the target project.                                                       |
| `--path <path>`                 | Select the destination relative to the workspace root.                           |
| `--language <ts\|js>`           | Request a source language. The built-in generator accepts `ts` and refuses `js`. |
| `--strict` or `--no-strict`     | Set TypeScript strict mode for a template that accepts it.                       |
| `--collection <package>`        | Select the collection explicitly.                                                |
| `--no-interactive`              | Disable prompts for missing values.                                              |

Flags take precedence over the project's `generateOptions`, which take precedence over `generateOptions` at the workspace root. `spec` can be a boolean or a map keyed by schematic name. Collection-based generation also reads the configured defaults for `spec`, `flat`, `specFileSuffix`, and `baseDir`.

For the built-in generator, the nearest module is the default registration target. Controllers go in `controllers`. Services, providers, gateways, guards, interceptors, filters, middleware, and pipes go in `providers`. Modules and resources go in `imports`. Module lookup stays within the configured source root. If a required registration has no target, the CLI exits nonzero before writing files. Move the output under the source root, select a module with `--module`, or use `--skip-import` to create files without registration. An existing file also stops generation.

For example, these commands add a `UsersModule`, then generate a controller and service in the feature directory. The first command previews where the module will go. Run this example separately from the `resource users` walkthrough, since that schematic also creates the module, controller, and service.

```bash
aponia g module users --dry-run
aponia g module users
aponia g controller users
aponia g service users
```

Expect the controller and service runs to print an `UPDATE` for `src/users/users.module.ts`. To generate a controller without a spec, use a command such as `aponia g router health --no-spec`.

### Select a collection

`aponia generate` uses `--collection <package>` first, then a custom `collection` in `aponia-cli.json`. When the collection is absent or the configuration names the default `@aponiajs/schematics`, the CLI uses its Aponia-native templates. Passing `--collection @aponiajs/schematics` explicitly loads the package's upstream Nest-compatible factories.

The selected collection's `collection.json` names the factory. The CLI applies its option schema when present. It resolves the package locally and executes its code, so run collection-based generation only in a trusted workspace. A missing collection or schematic ends the command with an error.

Compare the two previews in a starter project that uses the default configuration. The built-in generator lists an `UPDATE` to `src/app.module.ts`. The explicitly selected factory lists only the controller and its spec.

```bash
aponia g controller health --dry-run
aponia g controller health --collection @aponiajs/schematics --dry-run
```

### Add a workspace application

Use the built-in `aponia g app <name>` when a repository needs a second application. Start in the original project root with the built-in collection active. Preview the migration before you apply it.

```bash
aponia g app admin --dry-run
aponia g app admin
```

The first built-in app generation converts a standard application to workspace layout. The preview shows `CREATE` lines under both app directories and an `UPDATE` to `aponia-cli.json`. The CLI uses the original package name to choose `apps/<original>`. It moves the original source tree and any `scripts/`, `test/`, and `dist/` directories into that app. It creates `apps/admin` with its own `tsconfig.app.json`. In `aponia-cli.json`, both apps appear under `projects` and `monorepo` is `true`.

Root dependencies and Bun configuration stay at the workspace root. The original app remains the default for `aponia start`, `aponia build`, and component generation. Root starter scripts such as `bun start`, `bun run build`, and `bun run test:e2e` still run the original app. Select a different app with `--project <name>` or by name where the command accepts a project positional.

The preview runs the same preflight as the write. The CLI refuses occupied targets, symbolic link directories, and relative imports between moved code and files that stay at the workspace root. Review custom root scripts outside `scripts/`, computed paths, and relative references in custom tooling after the move. The CLI can adjust the starter's known paths. Custom tooling may need manual changes.

### Generate a resource

A resource groups a module, a service, and the classes that receive requests or messages. Choose a transport with `--type`. REST is the default. The generator includes create, read, update, and delete entrypoints by default. Pass `--no-crud` to omit them.

| `--type`                          | Output and integration                                                                                                                                                                              |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rest`                            | A mounted HTTP controller. The CRUD variant uses route validation models.                                                                                                                           |
| `graphql` or `graphql-code-first` | A code-first resolver scaffold beside the service. The module registers the service. Wire the resolver through `GraphQLModule.forRoot` with the service in `inject`.                                |
| `graphql-schema-first`            | A schema-first resolver scaffold beside the service. Wire it through the same GraphQL registration.                                                                                                 |
| `microservice`                    | A registered `@Controller()` with `@MessagePattern()` methods for CRUD. Connect a transport through the `microservices` option on `AponiaFactory.create`.                                           |
| `ws`                              | A provider-registered WebSocket gateway. CRUD events end in `.create`, `.findAll`, `.findOne`, `.update`, and `.remove`. `@SubscribeMessage()` binds the event and `@MessageBody()` reads its data. |
| `mvc`                             | An Aponia extension for server-rendered views. It emits a controller that calls `view("./views/index.blade.html", ...)`, a model entity, and a co-located template under `src/<name>/views/`.       |

To generate a REST resource in a project that does not already have a `users` feature, run `aponia g resource users --type rest`. The CLI creates the following files and imports the resource module into the selected parent. Pass `--no-spec` to omit both spec files.

```text
src/users/
|-- entities/
|   `-- user.entity.ts
|-- users.controller.spec.ts
|-- users.controller.ts
|-- users.module.ts
|-- users.model.ts
|-- users.service.spec.ts
`-- users.service.ts
```

`users.model.ts` pairs each validator with its own `@Validation()` class. The same-named interface derives the class's instance fields from the validator. The create input, partial update input, and shared path parameters each have a class.

```ts
import { Validation, type InferValidatorOutput } from "@aponiajs/common";
import { t } from "elysia";

const createUserSchema = t.Object({
  name: t.String({ minLength: 1 }),
});

const updateUserSchema = t.Partial(createUserSchema);
const userParamsSchema = t.Object({ id: t.String() });

@Validation(createUserSchema)
export class CreateUser {}
export interface CreateUser extends InferValidatorOutput<typeof createUserSchema> {}

@Validation(updateUserSchema)
export class UpdateUser {}
export interface UpdateUser extends InferValidatorOutput<typeof updateUserSchema> {}

@Validation(userParamsSchema)
export class UserParams {}
export interface UserParams extends InferValidatorOutput<typeof userParamsSchema> {}
```

The controller uses those classes in both its route schemas and parameter types. For example, an update validates the identifier and body before passing them to the service.

```ts
@Post("/", { body: CreateUser })
create(@Body() input: CreateUser) {
  return this.usersService.create(input);
}

@Patch(":id", { params: UserParams, body: UpdateUser })
update(@Param() params: UserParams, @Body() input: UpdateUser) {
  return this.usersService.update(params.id, input);
}

@Delete(":id", { params: UserParams })
remove(@Param() params: UserParams) {
  return this.usersService.remove(params.id);
}
```

The generated REST schemas use Elysia's `t` builder. To use a [Standard Schema](https://standardschema.dev) validator such as Zod, ArkType, or Valibot, edit `users.model.ts`. Keep one complete validator per class. The GraphQL, microservice, and WebSocket scaffolds use their own input or data transfer object files. See [Validation](../learn/07-validation.md) for the model pattern.

To generate a gateway on its own, use `aponia g gateway events`. The CLI registers the class in `providers`, so the gateway can mount when the application boots.

```ts
import { WebSocketGateway } from "@aponiajs/common";

@WebSocketGateway("/events")
export class EventsGateway {}
```

The decorator declares a mount path. Add handlers to receive named messages. [WebSocket gateways](../platforms/websockets.md)

## Create an application

From the directory that will contain the project, generate a Bun starter and run its development script. Choose a lowercase kebab-case name such as `users-api`, `commerce-service`, or `internal-tools`. The destination must be free. Generated manifests pin Aponia runtime packages to the CLI release.

```bash
aponia new my-api
cd my-api
bun run dev
```

With the default `PORT` of `3000`, open `http://localhost:3000/`. The starter responds to `GET /` with `Hello from my-api!`. Run `bun test` in the project to check the starter.

| Option                                     | Effect                                                                                   |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `--directory <dir>`                        | Set the destination directory.                                                           |
| `--type <bun\|esm\|cjs>`                   | Choose the template set. Defaults to `bun`.                                              |
| `--test-runner <bun\|vitest\|jest>`        | Select the runner supported by the template set.                                         |
| `--minimal`                                | Generate a single-file Bun or ESM starter. CommonJS rejects the option.                  |
| `--package-manager <bun\|npm\|pnpm\|yarn>` | Choose the installer. Defaults to Bun.                                                   |
| `--language <ts\|js>`                      | Request a source language. The built-in templates emit TypeScript.                       |
| `--strict` or `--no-strict`                | Control TypeScript strict mode. The default is on.                                       |
| `--collection <package>`                   | Write the collection name into `aponia-cli.json` for future generation.                  |
| `--observe` or `--no-observe`              | Include or omit the Bun starter's devtools registration and related generated guidance.  |
| `--skills <list>` or `--skip-skills`       | Select agent clients (`codex`, `claude`, `cursor`, `all`) or skip guidance installation. |
| `--skip-git`                               | Skip Git initialization.                                                                 |
| `--skip-install`, `-s`                     | Write files without installing dependencies.                                             |
| `--dry-run`, `-d`                          | Preview the generated files.                                                             |

Use `--type bun` with `--test-runner bun` for `.ts` imports and `bun test`. Use `--type esm --test-runner vitest` for ESM with `.js` imports, or `--type cjs --test-runner jest` for CommonJS with extensionless imports. The CLI reports a mismatched runner by name. The ESM and CommonJS templates omit the devtools registration. `--no-observe` omits it in the Bun template and removes its references from `README.md`, `AGENTS.md`, `llms.txt`, `.env.example`, and the logger documentation.

The following commands illustrate separate choices for the same destination. Run one in an empty target location.

```bash
aponia new my-api --skip-install
aponia new my-api --dry-run
aponia new my-api --type esm --test-runner vitest
aponia new my-api --type cjs --test-runner jest
aponia new my-api --minimal --no-observe
```

The built-in starter names `@aponiajs/schematics` in `aponia-cli.json`. Its entrypoint selects the runtime adapter.

## Generated project

The default Bun starter uses a flat `src/` layout. Keep the bootstrap in `main.ts`, route methods in the controller, and application behavior in the service. Later resources live under `src/<resource>/` and register through `AppModule` or a feature module. Application source uses decorated classes and the platform factory. The initial files include the following paths.

```text
my-api/
|-- .env.example
|-- .gitignore
|-- AGENTS.md
|-- aponia-cli.json
|-- bunfig.toml
|-- llms.txt
|-- package.json
|-- README.md
|-- scripts/
|   |-- build.ts
|   `-- inspect.ts
|-- tsconfig.json
|-- vite.config.ts
|-- src/
|   |-- app.controller.spec.ts
|   |-- app.controller.ts
|   |-- app.module.ts
|   |-- app.service.ts
|   |-- config.ts
|   |-- descriptors.generated.ts
|   |-- invokers.generated.ts
|   |-- logger.ts
|   `-- main.ts
`-- test/
    `-- app.e2e-spec.ts
```

`src/main.ts` passes `AppModule` and the application logger to `AponiaFactory.create`. `AppModule` provides `AppConfig`, whose schema validates `PORT` once during boot. The entrypoint then calls `application.get(AppConfig)` and passes its `port` to `listen`. [Configuration](../build/configuration.md)

For source runs, `bunfig.toml` preloads `@aponiajs/platform-elysia/register`. The preload registers the in-memory compiler. The starter's `main.ts` boots from the decorated module without importing either generated file. Run `bun run dev`, `bun start`, or `bun test` before a build. `bun run build` refreshes both files as part of bundling, and `scripts/inspect.ts` reads the descriptor artifact. See [Introspection](../platforms/introspection.md) for the inspection output.

The default `AppModule` imports `DevtoolsModule.forRoot(...)` with literal options. It passes the same logger as the factory, so devtools can expose the startup log. Set `APONIA_DEVTOOLS=true` to enable `/__devtools` on the application's address. The registration is recorded as descriptor data — its literal options are replayed in the generated module — so the default root stays eligible for generated module descriptors. A registration whose options the build cannot record still declines the root, and the in-memory compiler then boots the decorated root and mounts the devtools module. [Dynamic module descriptors](./dynamic-module-descriptors.md) [Devtools](../services/devtools.md)

Pass the [route invoker artifact](#route-invokers) and set `strictCodegen: true` on `AponiaFactory.create` to require generated invokers. Boot fails with `UNSAFE_CODE_GENERATION` if a compiled route has no usable generated invoker or a controller is request-scoped. This holds on every platform: Elysia consumes the artifact through its own route compiler, and Hono, H3, Node, and Deno run the single-pass pipeline with a generated binding as the handler stage when `singlePassPipeline: true`. Without the pipeline flag a generated invoker is coverage-only for `strictCodegen` while the platform's own compilation serves the request. Set `allowDecoratedFallback: true` beside `strictCodegen` to fall back to the decorated lowering for a route with no generated invoker instead of failing the boot; the fallback is never silent — the boot logs one line per route that falls back, naming the route. The default of `strictCodegen` stays `false`; flipping it to `true` is [open] for the v2.0.0 cut.

## Libraries

Use `aponia g library <name>` for a private package within a workspace. Use `--publish` for npm package metadata and exports. A plugin uses the same scaffold with `kind: "plugin"`, a controller, and an HTTP policy. Use `aponia library new <name> --scope <scope>` when the package should live outside the workspace. Add `--kind plugin` for a standalone plugin.

For one walkthrough, generate a publishable `widgets` package and check its surface. Choose one generator for that directory.

```bash
aponia g library widgets --publish
aponia library check libs/widgets --publish
aponia library check libs/widgets --json
```

The check is read-only. It exits nonzero when the manifest or required files fail validation. `aponia library search security` finds entries in the bundled catalog. Add `--remote` to include community npm packages or `--json` for machine-readable output. See [Authoring a library](./libraries.md) for the layout, checks, and publishing steps. See [Authoring a plugin package](./plugin-packages.md) for the contribution contract.

## Manifest

Run `aponia manifest` when a tool needs the public framework contract for the installed release. It prints JSON containing the framework version, packages, decorators, metadata keys, error codes, route slots, schematics, lifecycle hooks, and versioning strategies.

Contract version 2 reports `http`, `websockets`, `streaming`, `multipart`, and `backgroundWork` as platform capabilities. It also reports the refusal code and the `PLATFORM_ADAPTER_HOST` token. The contract is checked against runtime source by `scripts/framework-contract.spec.ts`. [Agent surface](../agent/README.md)

## Agent

Run `aponia agent init --clients codex,claude,cursor --dry-run` to preview guidance files for a project. Rerun it without `--dry-run` to update the Aponia guidance block in `AGENTS.md` and install the client rules in `.agents/skills/aponia/SKILL.md`, `.claude/skills/aponia/SKILL.md`, and `.cursor/rules/aponia.mdc`. The installer preserves existing guidance outside its block. [Guidance installation](../agent/README.md#guidance-installation)

## Build

Run `aponia build` from the project root. Select a project by name or with `--project <name>` (`-p`). The CLI resolves its directory from `aponia-cli.json`. With `--all`, it builds each configured project and stops at the first failure. Without either selection, it uses the workspace root. Use `--config <file>` to read a different configuration or `--path <path>` to select the build directory.

```bash
aponia build                 # run the default build
aponia build api             # build one configured project
aponia build --all           # build every configured project
aponia build --dry-run       # preview what the CLI will run or generate
aponia build --watch         # pass --watch to the build script
aponia build --type-check    # pass --type-check to the build script
aponia build --builder swc   # select tsc or swc through the project's build
aponia build --no-strict-safety  # build without the safety gate
```

Strict safety is the default gate for `aponia build`: before any artifact is written, the compiler engine analyses the project and refuses the build on any APO-E101–APO-E105 finding. A refused build writes nothing. Pass `--no-strict-safety` to build without the gate. When the build runs through the Bun plugin instead of the command, the opt-out is `buildPlugin({ strictSafety: false })` in the project's `scripts/build.ts`. See [Check](#check).

When the selected directory has a `build` script, the CLI runs `bun run build` there and forwards `--watch`, `--type-check` or `--no-type-check`, `--emit-declarations`, and `--builder`. `--tsc` and `--swc` are short forms for `--builder`. The Bun starter's `scripts/build.ts` runs `Bun.build` with `buildPlugin()` and refreshes both artifacts. The ESM and CommonJS starters run `tsc`. If the project has no build script, the CLI runs the artifact generator directly. The generator reads source without booting the application, connecting to services, or running provider factories. The CLI rejects `--webpack` and `--rspack` by name.

### Route invokers

An invoker binds route arguments and calls a controller method. To provide invokers ahead of startup, build the project and pass the exported artifact from `<sourceRoot>/invokers.generated.ts` to the factory — Elysia, Hono, H3, Node, and Deno all accept it.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { controllerInvokerArtifact } from "./invokers.generated.ts";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, {
  invokers: controllerInvokerArtifact,
});
```

The artifact records the AponiaJS and Elysia versions used during the build. The runtime validates the AponiaJS version and uses the Elysia version for diagnostics. If the runtime refuses an artifact, `RoutesResolver` logs the reason and route bindings compile at startup. The same compilation handles routes the generator declines and applications that omit the artifact.

The generated module also exports the frozen `generatedInvokerStageOrder` — the single-pass stages in the order every invoker runs them (`match`, `guard`, `decode`, `handler`, `serialize`). Each emitted invoker is the handler stage of that pipeline: the platform runs the guards before the decode and the decode before the invoker, so a guard refusal never pays the parse cost. `checkGeneratedInvokerContract` in `@aponiajs/compiler` proves the stage order a module states and the absence of reflection reads in it.

### Module descriptors

A module descriptor records the module graph as data, including controller and provider declarations. To boot from this graph, use the `moduleDescriptorArtifact` export from `<sourceRoot>/descriptors.generated.ts`. The entrypoint still names the root module class so the factory can find its descriptor.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { moduleDescriptorArtifact } from "./descriptors.generated.ts";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, {
  descriptors: moduleDescriptorArtifact,
});
```

The artifact contains descriptors keyed by class name and records the AponiaJS and Elysia versions. When the runtime accepts the artifact for the root, it reports the selected graph under `RoutesResolver`.

```text
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [RoutesResolver] Booting AppModule from the generated module descriptors, so the declared graph serves this application. +0ms
```

The factory falls back to decorator metadata for the whole application if the artifact came from a different AponiaJS release, has no module record, or has no valid descriptor for the named root. `RoutesResolver` logs the reason. An accepted artifact can still contain an older graph and return `404` for a newly generated route. Rerun `aponia build` after changing a controller or module.

The build reads declarations under the project's configured source root. In `imports`, `controllers`, and `exports`, use single identifiers that name recognized declarations in that source. The analyzer recognizes `@Module()`, `@Controller()`, `@Injectable()`, and `@WebSocketGateway()` classes. A dynamic module registration is recorded instead of declined when the build can read it: a `forRoot()` / `forRootAsync()` / `register()` / `registerAsync()` / `forFeature()` / `forFeatureAsync()` call with literal options — or an async registration with `useFactory`, `useClass`, or `useExisting` — is replayed in the generated module, whether it appears inline or through an exported `const`. A registration the build cannot record is declined with a `DYNAMIC_*` reason code, and its module keeps booting from its decorators. See [Dynamic module descriptors](./dynamic-module-descriptors.md) for the exact contract. A module class from an installed package also falls outside the analyzer's source boundary.

A decline names the declaration the build could not read. For example, a controller or route with `@Serialize()`, `@Version()`, `@Deprecated()`, or `@Sse()` requires decorator-based bootstrap. The output below shows an invoker file written alongside a module decline.

```text
CREATE src/invokers.generated.ts
DECLINED module UsersModule: @Module in /app/src/users/users.module.ts must declare "providers" as an array literal to be read statically.
```

The emitter omits a declined module in full, including when it declines just one of the module's routes. Modules that import it are omitted as well. If some modules qualify, the file contains those modules. If none qualify, the build replaces an existing descriptor file with an empty record. Projects that have never had a descriptor file still get their invoker file. Read the `DECLINED` line and rebuild after addressing any declaration you want the analyzer to handle.

For a gateway the build can read, it emits `defineWebSocketGateway(...)` with the path, message handlers, and server properties. For a route schema that names a `@Validation()` model, it emits the validator the model declares. This can include private `const` values folded into the expression. When two models have the same name, the build keeps the class reference and that route resolves it at runtime. If the validator depends on a private mutable binding or another name the emitter cannot import or inline, the build reports a decline.

### Generating during a bundle

If your entrypoint imports generated files, regenerate them before the bundler resolves its imports. Register the CLI's `buildPlugin()` in a script that calls `Bun.build`. The default Bun starter already registers it in `scripts/build.ts`. The sample below shows the minimum setup for an existing Bun project.

```ts
// scripts/build.ts
import { buildPlugin } from "@aponiajs/cli";

const result = await Bun.build({
  entrypoints: ["./src/main.ts"],
  outdir: "./dist",
  target: "bun",
  plugins: [buildPlugin()],
});
if (!result.success) process.exit(1);
```

```bash
bun run scripts/build.ts
```

Bun awaits `onStart` before resolving imports, so a bundle can read the files from this build. The `bun build` command has no flag to register a plugin. Use the script to register it or use [Build](#build) to run generation directly in a project without a build script.

| Option    | Meaning                                                                |
| --------- | ---------------------------------------------------------------------- |
| `cwd`     | Directory to resolve the project from. Defaults to `process.cwd()`.    |
| `project` | A named project from `aponia-cli.json`, for a multi-project workspace. |

The plugin prints `CREATE`, `UPDATE`, and `DECLINED` lines. The Bun starter already contains the files, so an ordinary rebuild reports `UPDATE` for the ones it refreshes. If generation throws, the plugin fails the bundle with that error and leaves the existing artifacts on disk.

Generated modules are TypeScript source that the project's checks read. The CLI formats them with the project's installed Vite+ formatter when available, then tries its own pinned `oxfmt`. If neither loads, it writes the emitter's TypeScript output. Keep the files in version control when your project uses them and regenerate after changes to routes or the module graph.

## Check

`aponia check` runs the compiler engine over a project's sources and reports safety findings. It shares the engine with the `aponia build` gate and the `aponia dev` watch, so the same rule reports the same diagnostic in all three places. Run it from the project root, or pass a path; it checks `<path>/src` when that directory exists, otherwise `<path>` itself.

```bash
aponia check                        # advisory: report findings, exit 0
aponia check --strict-safety        # fail the check on any finding, exit 1
aponia check examples/basic         # check one project
aponia check --path examples/basic  # the same, with the --path spelling
```

Each finding is a rustc-style diagnostic with an `APO-E###` code, a `file:line:col` location, a source snippet, and a `help:` suggestion. The format is the same one every surface renders; see [Rust-style diagnostics](../build/invariants.md#rust-style-diagnostics) for the full format, the code registry, and the color rule:

```text
error[APO-E102]: mutable shared state in long-lived class "CounterService": field "count" is written outside the constructor
  --> src/counter.service.ts:8:5
  |
8 |     this.count += 1;
  |     ^^^^^^^^^^^^^^^^
  |
  = help: guard "count" with RwCell or SharedStateService from @aponiajs/lifetimes, or move the state into a request-scoped provider.
```

The rules are APO-E101 (request-scoped value stored in a singleton field), APO-E102 (mutable shared singleton state), APO-E103 (transaction handle escaping its callback), APO-E104 (route body without validation), and APO-E105 (owned value never consumed or closed). See [Safety invariants](../build/invariants.md#static-safety-analysis-aponia-check) for the full table and the deliberate limits: these rules are heuristics over source, not a proof that a program is safe.

## Safety behavior

- `--dry-run` checks names and discovers templates before printing the plan. It leaves files and dependencies untouched.
- The application generator refuses to merge into or overwrite an existing destination. It produces deterministic, sorted output.
- Value-free flags reject attached values. For example, `--dry-run=true` exits nonzero before writing. This applies to `--dry-run`, `--skip-install`, `--flat`, `--spec`, `--skip-import`, `--crud`, `--publish`, `--interactive`, `--type-check`, `--emit-declarations`, `--strict-safety`, `--check`, `-d`, and `-s`. Use supported `--no-*` forms to negate options. A bare flag leaves the next positional available, so `aponia new --dry-run my-api` reads `my-api` as the name.
- The CLI spawns processes with an argument array. `aponia new` inherits the terminal during install and uses Bun by default. If the install fails, it removes the incomplete generated application and exits with a failure.

Run `aponia help` to check the options in your installed release. See the [CLI package](../../packages/cli/README.md) and the [published package catalog](../reference/packages.md).
