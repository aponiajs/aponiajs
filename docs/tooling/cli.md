# Aponia CLI

The CLI is published on npm as
[`@aponiajs/cli`](https://www.npmjs.com/package/@aponiajs/cli). The matching
[`create-aponia`](https://www.npmjs.com/package/create-aponia) package provides
the `bun create` entrypoint.

## Install

Install the CLI globally with Bun, then invoke `aponia` directly:

```bash
bun add --global @aponiajs/cli
aponia --version
```

## Design reference

The Aponia CLI follows the parts of the Nest CLI contract that fit a Bun-first
Elysia application:

- `new` is the standard application generator;
- `n` is its short alias;
- `--dry-run` and `-d` report changes without writing;
- `--skip-install` and `-s` create files without installing dependencies;
- `generate` and `g` expose the complete built-in Nest schematic catalog, plus
  the Aponia-only `plugin` and `mcp` extensions;
- `--collection` resolves a package's `collection.json`;
- generated declarations are registered in the nearest module by default;
- generated projects use a canonical source root and a small bootstrap file;
- workspaces hold `apps/<name>` and `libs/<name>`, as `nest-cli.json` workspaces
  do;
- project metadata lives in `aponia-cli.json`, with the `nest-cli.json` schema.
  `aponia.json` is accepted once with a deprecation warning.

The Bun-first default is an Aponia extension: `aponia new` emits a Bun runtime
project with `.ts` import extensions and `bun test`. Pass `--type esm` or
`--type cjs` for the Nest-compatible template sets, which run Vitest or Jest
respectively; only the ESM set adds `.js` extensions. `.js` extensions never
appear in the Bun default or in the CommonJS set.

Official Nest references:

- <https://docs.nestjs.com/cli/overview>
- <https://docs.nestjs.com/cli/usages>
- <https://docs.nestjs.com/cli/workspaces>
- <https://docs.nestjs.com/first-steps>
- <https://docs.nestjs.com/modules>
- <https://docs.nestjs.com/controllers>

## Commands

```text
aponia new <name> [options]
aponia n <name> [options]
aponia generate <schematic> <name> [options]
aponia g <schematic> <name> [options]
aponia update [options]
aponia build [project] [options]
aponia start [app|entry] [options]
aponia info [options]
aponia add <package> [options]
aponia dev [entry] [options]
aponia help
aponia version
```

`aponia dev` runs one entrypoint under Bun's watcher, defaulting to
`src/main.ts`. It spawns `bun --watch <entry>` with the terminal inherited, so
the watcher's reload output and the stop signal reach the process that started
the CLI, and it returns the watcher's exit code. It starts no server of its own
and reads no configuration: the entrypoint is the application's own `main.ts`.

`aponia start` runs the configured project's entry without a watcher by default.
A positional that names a configured project starts that project; any other
positional is read as an entry file. It runs the configured `exec` (default
`bun`), and accepts `--watch`, `--debug`, `--path`, and `--config`. `--prod`
runs `dist/<entry>.js`.

`aponia update` (also `aponia g upgrade`) rewrites every `@aponiajs/*`
dependency to the running CLI release and installs unless `--skip-install` is
passed. `--tag` must name the channel the pinned release belongs to.

`aponia add <package>` resolves the package's `collection.json`, runs its
`ng-add`, `nest-add`, or `add` schematic, and installs. A package with no
collection, or a collection with no add schematic, fails with a plain `Error`
naming the package.

`aponia info` prints the CLI, framework, Bun, workspace, project, lockfile,
Vite+, and Git facts; `--json` prints one object.

Project names must use lowercase kebab-case:

```text
users-api
commerce-service
internal-tools
```

The generator refuses to overwrite an existing target directory.
Generated manifests pin Aponia runtime packages to the CLI version so decorators
and runtime packages cannot drift to different releases.

## Configuration

`aponia-cli.json` follows `nest-cli.json` exactly:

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

The accepted keys are `language`, `collection`, `root`, `sourceRoot`, `entryFile`,
`exec`, `monorepo`, `compilerOptions`, `generateOptions`, and `projects`.
In a workspace, `root` is the directory of the default application.
`compilerOptions` accepts `tsConfigPath`, `webpack` (deprecated),
`webpackConfigPath` (deprecated), `plugins`, `assets`, `deleteOutDir`,
`allowOutsidePaths`, `manualRestart`, `builder`, `emitDeclarations`,
`bundleDependencies`, and `includeLibraryAssets`. `generateOptions` accepts
`spec`, `flat`, `specFileSuffix`, and `baseDir`. A project entry accepts
`type`, `root`, `entryFile`, `exec`, `sourceRoot`, `compilerOptions`, and
`generateOptions`. `defaultLibraryPrefix` is an Aponia extension that sets the
prefix workspace libraries are imported under; a library's `--prefix` overrides
it. `generateOptions` applies to `--collection` schematics as well as the
built-in generators.

The defaults are `@nestjs/cli`'s: `language: "ts"`, `sourceRoot: "src"`,
`entryFile: "main"`, `projects: {}`, `monorepo: false`, `compilerOptions` with
a `tsc` builder, `webpack: false`, empty `plugins` and `assets`, and
`manualRestart: false`. `collection` names `@aponiajs/schematics`, and `exec`
names `bun`.

Two legacy spellings are accepted with one warning each: an `aponia.json` file
is read as `aponia-cli.json`, and `language: "typescript"` is read as `"ts"`.
A legacy `platform` key is dropped: a generated application is platform-neutral,
and the adapter is chosen in `main.ts`.

`tsc` and `swc` build with the project's own Bun/Vite+ build. `webpack` and
`rspack` are refused when the configuration loads, with a plain `Error` naming
the supported builders.

## Generate

The published `@aponiajs/cli` package supports the Nest CLI's built-in
schematics:

| Schematic       | Alias     | Output                     |
| --------------- | --------- | -------------------------- |
| `application`   | —         | application starter        |
| `app`           | `sub-app` | workspace application      |
| `library`       | `lib`     | workspace library          |
| `configuration` | `config`  | `aponia-cli.json`          |
| `upgrade`       | `update`  | update the Aponia packages |
| `mcp`           | `mcp`     | MCP tools module (Aponia)  |
| `plugin`        | `pl`      | workspace plugin (Aponia)  |
| `class`         | `cl`      | plain class                |
| `controller`    | `co`      | HTTP controller            |
| `decorator`     | `d`       | custom decorator           |
| `filter`        | `f`       | exception filter           |
| `gateway`       | `ga`      | WebSocket gateway          |
| `guard`         | `gu`      | request guard              |
| `interface`     | `itf`     | TypeScript interface       |
| `interceptor`   | `itc`     | request interceptor        |
| `middleware`    | `mi`      | route middleware           |
| `module`        | `mo`      | Aponia module              |
| `pipe`          | `pi`      | parameter pipe             |
| `provider`      | `pr`      | injectable provider        |
| `resolver`      | `r`       | GraphQL resolver           |
| `resource`      | `res`     | complete resource          |
| `service`       | `s`       | injectable service         |

`router`, `routers`, and `route` are convenience aliases for `controller`, since
Aponia controllers own the Elysia route declarations. The verified Nest set has
no `enum`, `test`, or `dto` schematic; `plugin` and `mcp` are Aponia extensions.

```bash
aponia g module users
aponia g controller users
aponia g service users
aponia g router health --no-spec
aponia g resource users --type rest
aponia g configuration
aponia g app admin
aponia g library widgets
```

Component options follow Nest conventions:

```text
--dry-run, -d
--flat / --no-flat
--spec / --no-spec
--spec-file-suffix <name>
--skip-import
--module <name>
--project, -p <name>
--path <path>
--language <ts|js>
--strict / --no-strict
--collection <package>
--no-interactive
```

The built-in generator emits TypeScript only and refuses `--language js`.
`aponia generate` uses `--collection <package>` first, then a custom `collection`
in `aponia-cli.json`. The selected collection's `collection.json` names the
factory. Generation executes code from the locally resolved collection, so only
run it in a trusted workspace. If the collection or schematic is missing, the
command fails rather than falling back to the built-in generator.
`generateOptions.baseDir` and `specFileSuffix` apply when a flag does not
override them.

An absent collection or the configured default `@aponiajs/schematics` uses the
CLI's Aponia-native templates. Passing `--collection @aponiajs/schematics`
explicitly loads the package's upstream Nest-compatible factories instead.

The flags that take no value — `--dry-run`, `--skip-install`, `--flat`,
`--spec`, `--skip-import`, `--crud`, `--publish`, `--interactive`,
`--type-check`, `--emit-declarations`, and the short aliases `-d` and `-s` —
reject an attached value instead of ignoring it, so `--dry-run=true` exits
non-zero and writes nothing. Negate one with `--no-flat`, `--no-spec`,
`--no-crud`, or `--no-interactive`. A flag does not consume the argument after
it, so `aponia new --dry-run my-api` reads `my-api` as the project name.

`aponia new` flags:

```text
--directory <dir>
--type <bun|esm|cjs>
--test-runner <bun|vitest|jest>
--minimal
--package-manager <bun|npm|pnpm|yarn>
--language <ts|js>
--strict / --no-strict
--collection <package>
--observe / --no-observe
--skills <list>
--skip-skills
--skip-git
--skip-install, -s
--dry-run, -d
```

`--type bun` is the default and pairs with `--test-runner bun`;
`--type esm` pairs with `vitest`, and `--type cjs` pairs with `jest`. A
mismatched pair is refused by name rather than producing a template set whose
scripts and spec files disagree. `--minimal` writes the single-file starter for
the Bun and ESM sets; the CommonJS set has no single-file form, so
`--type cjs --minimal` is refused by name. `--observe` and `--no-observe` control
the Bun starter's devtools surface; the Nest-compatible sets do not mount it.
`--no-observe` also lowers the generated `README.md`, `AGENTS.md`, `llms.txt`,
`.env.example`, and logger documentation to the project it emits, so no generated
guide describes a surface the application does not mount.

The built-in `aponia g app <name>` creates `apps/<name>` with
`tsconfig.app.json` and records it in `aponia-cli.json`. On the first app
addition to a standard project, the CLI also moves the original source tree,
`scripts/`, `test/`, and `dist/` (where present) under `apps/<original>`, using
the original package name. It registers both applications, sets
`monorepo: true`, and keeps the original as the default for `aponia start`,
`aponia build`, and component generation. Use `--project <name>` to target a
different application.

The root keeps its package dependencies and Bun configuration. Starter root
scripts such as `bun start`, `bun run build`, and `bun run test:e2e` still run
the original application. `--dry-run` reports the planned changes without
moving files. The command refuses occupied targets, symbolic link directories,
and relative imports between moved code and files that stay at the workspace
root. Custom scripts outside `scripts/`, computed paths, and relative references
in custom tooling configuration may need manual adjustment.

`aponia g library <name>` writes
`libs/<name>/src/{index.ts, <name>.module.ts, <name>.service.ts}` plus
`tsconfig.lib.json`, records the project with `type: "library"` and
`entryFile: "index"`, and maps `<prefix>/<name>` in the root `tsconfig.json`.
`--prefix` overrides the mapping prefix, whose default is `@app`. Add
`--publish` and `--scope @name` for a publishable package with `exports`,
`files`, `publishConfig`, both test lanes, `llms.txt`, `AGENTS.md`, and
`aponia.library.json`.

`aponia library new <name> --scope @name` creates the publishable package
standalone; add `--kind plugin` for a standalone plugin. `aponia library check`
validates either kind, `aponia library publish` runs
the check, build, and pack verification before an explicit publish, and
`aponia library search --remote` includes npm packages tagged
`aponia-library`.

Resources additionally support `--crud` / `--no-crud` and these transports:
`rest`, `graphql` (an alias for code-first), `graphql-code-first`,
`graphql-schema-first`, `microservice`, `ws`, and the Aponia `mvc` extension.
REST resources generate a mounted controller; GraphQL resources generate an
unconnected resolver scaffold — the class is emitted beside the service, but the
module registers only the service, and the file's own comment names the seam to
connect (`GraphQLModule.forRoot` with the service in `inject`); microservice
resources generate a registered `@Controller()` whose methods carry
`@MessagePattern()` — connect a transport in
`AponiaFactory.create({ microservices: [transport] })`; and WebSocket resources
generate a provider-registered gateway. A CRUD WebSocket
resource maps `<resource>.create`, `.findAll`, `.findOne`, `.update`, and
`.remove` through `@SubscribeMessage()` and injects event data with
`@MessageBody()`. MVC resources (`--type mvc`) generate a feature folder with
a controller calling `view("./views/index.blade.html", ...)`, a model entity, and
a co-located view template under `src/<name>/views/`. A standalone gateway is
immediately mountable:

```ts
import { WebSocketGateway } from "@aponiajs/common";

@WebSocketGateway("/events")
export class EventsGateway {}
```

See the [WebSocket gateway guide](../platforms/websockets.md) for the event envelope and
runtime behavior.

A REST CRUD resource also generates `<name>.model.ts`, which owns the route
validation model for that resource:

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

The resource's two spec files are written with it, and `--no-spec` leaves them
out.

`users.model.ts` keeps each raw validator beside one exported validation-model
class. The same-named interfaces derive their fields from those validators, so
each field is declared once and controller methods use the classes directly:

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

The generated controller consumes those classes directly:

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

Schemas use Elysia's `t` builder, which ships with the platform peer dependency.
Swap in any [Standard Schema](https://standardschema.dev) validator — Zod,
ArkType, Valibot — by editing that one file. Each class owns exactly one complete
validator; create, update, and path-parameter contracts are intentionally
separate. Non-REST transports continue to generate ordinary DTO files.

CLI flags override project-specific `generateOptions`, which override global
`generateOptions` in `aponia-cli.json`. `spec`, `flat`, `specFileSuffix`, and
`baseDir` defaults are supported. `spec` may be a boolean or a map keyed by
schematic name.

Controllers are added to `controllers`; services, providers, gateways, guards,
interceptors, and filters to `providers` — an enhancer only reaches a route when
the graph can resolve it, so the schematic declares it; and modules and
resources to `imports`. Use `--skip-import` to create files
without changing a module, or `--module <name>` to select the declaring module.
Registration only searches the configured source root, so `--path` pointing
outside it leaves no module to update; that run fails with a non-zero exit code
and writes nothing. The update is computed before any file is written, and the
generator refuses to overwrite an existing file.

## Create an application

```bash
aponia new my-api
aponia new my-api --skip-install
aponia new my-api --dry-run
aponia new my-api --type esm --test-runner vitest
aponia new my-api --type cjs --test-runner jest
aponia new my-api --minimal --no-observe
```

`aponia new` is Bun-first by default: `.ts` import extensions, `bun test`, and
the devtools surface. `--type esm` selects the Nest-compatible ESM set, whose
relative imports carry `.js` extensions and whose tests run under Vitest;
`--type cjs` selects the CommonJS set, which uses extensionless imports and
Jest. A generated application always names `@aponiajs/schematics` in
`aponia-cli.json`; the runtime adapter is chosen in `src/main.ts`.

## Generated project

```text
my-api/
|-- .env.example
|-- .gitignore
|-- AGENTS.md
|-- aponia-cli.json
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

An application can set `strictCodegen: true` on `AponiaFactory.create` to refuse
a route the build could not lower with `UNSAFE_CODE_GENERATION` instead of
compiling its handler at runtime. The committed `invokers.generated.ts` and
`descriptors.generated.ts` are refreshed by `aponia build`.

`src/config.ts` declares the application's configuration: one schema validates
`PORT` once at boot, provided by `AppModule` and read back through
`application.get(AppConfig)` in `src/main.ts`. The [configuration
guide](../build/configuration.md) covers the declaration, the two failure codes, and the
deliberate limits.

The generated runtime flow is:

```text
main.ts
  -> AponiaFactory.create(AppModule, {
       descriptors: moduleDescriptorArtifact,
       invokers: controllerInvokerArtifact,
       logger: appLogger,
     })
     -> AppModule
        -> imports: [DevtoolsModule.forRoot({ enabled, logger: appLogger })]
        -> provideConfiguration(AppConfig)
     -> AppController
     -> AppService
  -> application.get(AppConfig).port -> listen
```

`main.ts` owns only bootstrap configuration, the logger it holds, the read it
passes to `listen`, and `listen`. Decorated controllers own routes. Services own
application behavior. Generated application code does not import Elysia or
low-level runtime descriptors.

`src/logger.ts` holds the application's logger, and the same object goes to
`AponiaFactory.create` in `src/main.ts` and to `DevtoolsModule.forRoot` in
`src/app.module.ts`, so every bootstrap line is written through the logger the
application also holds.

The starter mounts [devtools](../services/devtools.md) itself through
`DevtoolsModule.forRoot(...)` in `AppModule`'s `imports`, and `src/app.module.ts`
enables it only when `APONIA_DEVTOOLS=true`, on the application's own address
under `/__devtools`. A registration is a `DynamicModule` rather than a
declaration `aponia build` can read from the project's own source, so a root that
imports one is reported as `DECLINED` and the committed `descriptors.generated.ts`
cannot serve that root: the inspection reports the decorated graph instead and
the registration still mounts. The [devtools guide](../services/devtools.md)
states that trade.

The starter ships both generated modules, and `src/main.ts` imports neither: a
`bunfig.toml` preload registers the platform's in-memory compiler, so a freshly
generated application lowers the decorated graph and compiles its routes without
a build having run. `bun run build` refreshes both modules instead of creating
them.

This is standard mode and intentionally matches the flat starter structure
created by `nest new`. Generated resources belong directly under
`src/<resource>` and are imported by `AppModule`; the CLI does not create an
artificial `src/modules/app` directory.

## Libraries

`aponia g library <name>` creates a private workspace package. Add `--publish`
for a publishable package with `exports`, `files`, `publishConfig`, both test
lanes, `llms.txt`, `AGENTS.md`, and `aponia.library.json`.

`aponia g plugin <name>` writes the same package surface with `kind: "plugin"`
in `aponia.library.json` and a neutral contribution set:
`src/<name>.controller.ts`, `src/<name>.policy.ts`, and a module that registers
the controller, the service, the options, an `HttpPolicy`, and
`requirePlatformCapabilities("<name>", ["http"])`. The generated source imports
no platform package and no HTTP runtime, and the manifest states no `platforms`
array; a native mount belongs in a separate `adapter` library. Both package
generators use the same scaffold, tests, and Nest-style `forRoot` /
`forRootAsync` registration; only the kind and the contribution files differ.

```bash
aponia g library widgets --publish
aponia g plugin widgets --publish
aponia library new widgets --kind plugin --scope acme
aponia library check libs/widgets --publish
aponia library check libs/widgets --json
aponia library search security
```

`aponia library check` is read-only and exits non-zero when the package surface,
the library manifest, or a required documentation file is missing. See
[Authoring a library](./libraries.md) for the contract and the generated layout.
`aponia library search <query>` reads the bundled catalog; `--json` prints it.

## Manifest

`aponia manifest` prints the framework contract as JSON. It lists the published
packages, framework version, decorators, metadata keys, error codes, route slots,
schematics, lifecycle hooks, supported versioning strategies, and the platform
capability set (`http`, `websockets`, `streaming`, `multipart`,
`backgroundWork`) with the refusal code and the adapter-host token. Contract
version 2 replaces the platform allowlist with capabilities. The contract is
guarded by `scripts/framework-contract.spec.ts` against the runtime sources, so
an agent can treat it as the machine-readable surface of one release.

## Agent

`aponia agent init --clients codex,claude,cursor` installs the same canonical
guidance into `AGENTS.md`, `.agents/skills/aponia/SKILL.md`,
`.claude/skills/aponia/SKILL.md`, and `.cursor/rules/aponia.mdc`. `--dry-run`
reports the files without writing them.

## Build

```bash
aponia build                 # run the configured project's build script
aponia build api             # build one configured project
aponia build --all           # build every configured project
aponia build --dry-run       # print the build command without running it
aponia build --watch         # pass --watch to the build script
aponia build --type-check    # pass --type-check to the build script
aponia build --builder swc   # supported: tsc or swc
```

`aponia build` resolves the project from `aponia-cli.json` (`--project` or a
positional name), then runs `bun run build` in that project's root with the
extra flags appended. `--webpack` and `--rspack` are refused by name: both map
to no build here, while `tsc` and `swc` map to the project's own Bun/Vite+
build. `--config` reads a different configuration file.

The Bun starter's `build` script runs `scripts/build.ts`, which bundles through
`Bun.build` with `buildPlugin()` and writes the two generated modules as part of
the bundle. The Nest-compatible ESM and CJS sets run `tsc`. A project with no
`build` script fails with the package manager's own error.

### Route invokers

`<sourceRoot>/invokers.generated.ts` holds the route invokers the runtime would
otherwise build at startup, rewritten as literal source, so the application no
longer compiles them from the handler's own text or calls `new Function` to do
it.

Pass it to the factory from your entrypoint:

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { controllerInvokerArtifact } from "./invokers.generated.ts";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, {
  invokers: controllerInvokerArtifact,
});
```

The generated file also records the AponiaJS and Elysia versions it was built
against. The runtime refuses an artifact from another framework release and
compiles every route from decorator metadata instead, so a file that was not
regenerated after an upgrade costs a slower cold start rather than a wrong
binding. The startup log names both versions when that happens.

A handler the analysis cannot prove stays on the runtime's own compile path, so
the application works whether or not every handler was generated and whether or
not the file exists. Nothing is required: omitting the option is still the
default, and the runtime behaves exactly as before.

### Module descriptors

`<sourceRoot>/descriptors.generated.ts` holds the application's module graph as
data — `defineModule` calls with declared controllers and providers — so the
application can boot without lowering decorated classes at all. A build writes it
when at least one `@Module()` could be read. When none could be read but a
descriptor module is already on disk, that file is replaced with an empty record
so the platform refuses the stale graph rather than adopting it; a project whose
modules are all built at run time and that has never had one gets no descriptor
module, and still gets its invoker module.

An `imports`, `controllers`, or `exports` entry is lowered only when it is a
single identifier naming a declaration the build read from the project's own
source — a `@Module()`, `@Controller()`, `@Injectable()`, or
`@WebSocketGateway()` class under the configured source root. A call expression
is not one, and neither is a `const` that holds its result: `CronModule.forRoot({ ... })` returns a
`DynamicModule`, a runtime value rather than a declaration, so no spelling of it
is lowered. An entry naming a module class from an installed
package declines for the same reason, because the build reads only the project's
own source. Each such entry prints its own `DECLINED` line, and the module that
wrote it is left out of the artifact whole.

Pass it to the factory from your entrypoint, which goes on naming the root module
class:

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { moduleDescriptorArtifact } from "./descriptors.generated.ts";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, {
  descriptors: moduleDescriptorArtifact,
});
```

The generated module exports `moduleDescriptorArtifact`: the descriptors keyed by
module class name, beside the AponiaJS and Elysia versions the file was built
against. Bootstrap looks up the name of the module you passed. When the artifact
holds a declaration for it, that declared graph serves the application, and the
startup log says so under `RoutesResolver`, so a route that behaves unexpectedly
can be traced to the graph that answered for it without reading the generated
file:

```text
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [RoutesResolver] Booting AppModule from the generated module descriptors, so the declared graph serves this application. +0ms
```

Otherwise the artifact is refused whole and the root module you named is lowered
from its decorators, with the same context reporting why. The artifact is refused
when it carries no module record, when it was built by another framework release,
or when it holds no declaration for the module you named; a refusal is not an
error, because the fallback is the bootstrap the application would have run
without the option at all. A file from another release, or one left behind by a
module rename, therefore costs a cold start rather than a boot that cannot start,
which is what makes the file an optimization an application can ship.

A refusal is not a freshness check. An artifact that names the module you passed
and was built by the release now running is used whole, current or not, so a
resource generated since the last build is absent from the graph the boot serves:
its routes answer `404` while the startup log reports an ordinary boot. Run
`aponia build` after a controller or a module changes to write the new graph into
the file.

Because the artifact is substituted as a whole, its fallback is per application
rather than per module. A module the build declined is missing from it, and a
module that imports one the build declined is left out with it, so an application
whose root is reachable from a declined module boots from its decorators
throughout. Everything it would have booted from is still there: the decorators
remain the authoring surface, and the generated file changes which graph is
lowered, never which declarations exist.

Neither of the two decorator reads a generated module used to leave behind
happens on a path the build generated:

- A gateway is declared, not discovered. `@WebSocketGateway()` and
  `@SubscribeMessage()` are read at build time and emitted as a
  `defineWebSocketGateway(...)` provider carrying the path, the handlers,
  and the server properties as data, so bootstrap mounts the same gateway from
  that plan instead of reflecting on the class.
- A route's schema slot states the validator, not the model class. A
  `@Validation()` model is read at build time and its validator expression is
  written into the generated route, so bootstrap hands Elysia that validator
  directly and never resolves a model class while a route mounts. A model whose
  validator reads a module-private binding of its own file is written out with
  that binding folded in, because no other file can name it. Two model classes
  that share a name are the exception: the build cannot tell which one a slot
  meant, so it copies the class name and that route keeps the run-time read.

The decorators remain the authoring surface, and the paths that still read their
metadata are the ones the build did not touch: a module the build declined, and
every application that does not hand the artifact over.

Anything the build cannot read is reported rather than guessed at. Each decline
prints its own line, which is not a change line:

```text
CREATE src/invokers.generated.ts
DECLINED module UsersModule: @Module in /app/src/users/users.module.ts must declare "providers" as an array literal to be read statically.
```

A declined module is left out of the artifact whole; a declined route also sinks
the module that declares it, because a controller is declared whole and emitting
it without a route would leave the application answering a 404 where it used to
answer with the handler. Fix what the line names and build again.

The command only reads source, so it never starts the application, never
connects to anything, and never runs provider factories. Run it again whenever a
controller or a module changes: a file left behind keeps serving the graph it
recorded, so a route added since the last build is missing from the application
until the next build writes it into the file. The starter's `bun run build`
does that generation through the plugin below, and `aponia build` runs the same
script, so one command writes the modules and bundles the application.

### Generating during a bundle

Because the two are separate, nothing forces an application to rebuild after a
controller changes, and an entrypoint that imports `invokers.generated.ts` only
bundles _correctly_ while that file is current. Register the build plugin in
whatever calls `Bun.build` to move the generation into the bundle itself:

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

The plugin runs both generators with the same discovery the command uses, so it
finds the project through `aponia-cli.json` the same way. Its options are passed
straight through:

| Option    | Meaning                                                                |
| --------- | ---------------------------------------------------------------------- |
| `cwd`     | Directory to resolve the project from. Defaults to `process.cwd()`.    |
| `project` | A named project from `aponia-cli.json`, for a multi-project workspace. |

Generation runs in the plugin's `onStart` hook, which Bun awaits before it
resolves the first import. That ordering is the whole point: the artifacts have
to exist before the bundler looks for the module that imports them. `bun build`
on the command line accepts no plugin flag, so registration is a script of your
own, as above.

The plugin prints the same `CREATE`/`UPDATE`/`DECLINED` lines the command prints,
and a generation failure fails the build: the generator's own error rejects it,
naming the declaration that has to change, rather than the bundle quietly
carrying the previous release's artifact. It writes nothing unless generation
completes, so the file on disk is untouched when that happens.

Registering it is opt-in for an application you already have. A project created
by `aponia new` starts with it registered: its `bun run build` runs
`scripts/build.ts`, which is the script above.

The starter commits both generated modules and its `src/main.ts` imports
`controllerInvokerArtifact` and `moduleDescriptorArtifact` and passes both to
`AponiaFactory.create`, so a freshly generated application serves through
generated route invokers from its first `bun run dev`, `bun start`, or
`bun test` — no build required. Each build refreshes them in place and reports
`UPDATE` rather than `CREATE`.

Both modules are laid out by a formatter that `@aponiajs/cli` calls rather than
imitates, so they are ordinary application source: your `vp check` reads them,
lint and format rules apply to them, and they belong in version control. If your
project has installed `vite-plus`, its copy of `oxfmt` formats the modules, which
is what makes the file a build writes the file your check accepts. If it has not,
the CLI's own `oxfmt` does, declared at an exact version so that the same sources
always produce the same bytes. A checkout where neither can be loaded is not an
error: the modules are still generated, in the layout the emitter wrote them.

A build that does not register the plugin behaves exactly as before, and
`aponia build` remains the way to generate without bundling.

The committed modules go stale when a controller or a module changes. The invoker
module is refused when it was built by another release, so a stale one costs a
slower cold start. The descriptor module is refused on the same release mismatch,
and also when it holds no declaration for the module the application names — but
a matching descriptor artifact is used whole, current or not, so a resource
generated since the last build answers `404` until the next build rewrites the
file.

## Safety behavior

- Dry-run performs template discovery and name validation without writing.
- Existing target directories are never merged or overwritten.
- Template output is deterministic and sorted.
- Process arguments are passed to `Bun.spawn` as an array.
- Installation uses the Bun executable and inherits terminal streams.
- Installation failure returns a nonzero CLI result and removes the incomplete
  generated directory.

See the [published package catalog](../reference/packages.md) for all AponiaJS npm
packages.
