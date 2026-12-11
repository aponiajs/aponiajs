# @aponiajs/cli — Agent Guide

Read the [repository guide](../../AGENTS.md) first. This file covers only what is
specific to this package.

## What this package owns

`aponia new`, `aponia generate`, `aponia build`, and the Bun build plugin that
runs the build generators during a bundle. It is independent of the runtime
packages and driven by libraries rather than hand-rolled parsing, with one
narrow exception: the diagnostic formatter in `@aponiajs/common`
(`packages/common/src/diagnostics/diagnostic-formatter.ts`) is the one
formatter every surface renders through, so the CLI imports it for
`formatCompilerIssue`, the CLI error rendering, and the warning rendering.
The formatter is pure and imports nothing else from the runtime packages, so
the exception does not pull any runtime behavior into the CLI. The CLI also
imports `@aponiajs/compiler` — the build-time compiler home — for the DI-plan
builder and the generated-invoker contract checker (`generation/di-plan.ts`,
`generation/controller-invokers.ts`); that package has no runtime dependency,
so the import pulls no runtime behavior either. Nothing else in this package's
source imports a runtime package.

| Domain                                     | Owns                                                                                            |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `bundler/`                                 | The opt-in Bun plugin that generates before a bundle resolves anything                          |
| `check/`                                   | The `aponia check` command: the APO-E101–E105 safety rules over source                          |
| `commands/`                                | Argument parsing, command contracts, help output, and `runCli`                                  |
| `compiler/`                                | The one compiler engine: one-shot and incremental analysis, the dev watch                       |
| `generation/`                              | Naming, project discovery, file planning, renderers, module updates, writes                     |
| `generation/controller-routes.ts`          | Build-time route analysis of controller source                                                  |
| `generation/controller-invokers.ts`        | Emits route invokers as literal source for every platform, with the frozen stage-order export   |
| `generation/di-plan.ts`                    | Builds DI plans from descriptor records, through `@aponiajs/compiler`                           |
| `generation/module-descriptors.ts`         | Build-time analysis of module, injectable, gateway, and model source                            |
| `generation/descriptor-emitter.ts`         | Emits the module graph as `defineModule` calls for the Elysia platform                          |
| `generation/source-imports.ts`             | Which names a file can read, and which one expression reads                                     |
| `generation/invoker-generator.ts`          | The `aponia build` command: scans a project and writes the invokers, descriptors, and route map |
| `generation/generated-source-formatter.ts` | Lays the written modules out with the project's formatter, else this one's                      |
| `generation/build-report.ts`               | The `CREATE`/`UPDATE`/`DECLINED` lines both entrypoints print                                   |
| `version.ts`                               | The version stamped into generated manifests                                                    |
| `templates/`                               | The canonical application starter input                                                         |

`generation/schematic-generator.ts` only orchestrates. Configuration lookup,
file planning, rendering, module registration, and filesystem writes remain
separate focused modules. `src/index.ts` is the only public barrel.

## Invariants

- The project configuration is `aponia-cli.json`, with the `nest-cli.json`
  schema and defaults. `aponia.json` is read once as a legacy fallback with one
  warning, `language: "typescript"` normalizes to `"ts"`, and a legacy
  `platform` key is dropped because an application is platform-neutral. The
  generator and the build require a configuration file; `info` and `start` read
  the defaults.
- `@aponiajs/schematics` is the collection `aponia-cli.json` names by default.
  An explicit `--collection` overrides a custom configured collection. Both
  resolve the selected package's `collection.json`, validate options against
  its schema, and run its factory. The configured default uses the CLI's
  built-in templates unless `--collection` explicitly names that package.
- On the first built-in `generate app`, `generation/workspace-application.ts`
  moves the original application and records both applications. Root package
  dependencies and Bun settings stay at the workspace root. The original is
  the default project, and root application scripts delegate to its directory
  so their relative paths continue to work. Detect collisions and unsupported
  relative imports before writing anything; dry runs use the same preflight.
- `webpack` and `rspack` are refused by name when a configuration loads or a
  `--builder` flag names them. `tsc` and `swc` map to the project's Bun/Vite+
  build.
- `aponia new` is Bun-first: `.ts` import extensions, `bun test`, and the Bun
  template set. `--type esm` selects the Nest-compatible ESM set (`.js`
  extensions, Vitest) and `--type cjs` the CommonJS set (extensionless imports,
  Jest). A `.js` extension must never appear in the Bun default.
- Reuse before build. CLI parsing, AST manipulation, case conversion, and
  inflection all come from maintained packages. File discovery is the one
  exception: it reads through the runtime's own `Bun.Glob`, because the
  maintained glob package carried a transitive advisory with no published fix.
  Do not hand-roll glob matching back; the matcher stays the runtime's.
- `runCli` prints `CREATE`/`UPDATE` change lines and returns an exit code. It
  never throws.
- Argument and generator input mistakes use plain `Error`/`TypeError`, not
  `AponiaError`.
- The flags that take no value stay declared in `parseOptions`' yargs-parser
  `boolean` list: that is what keeps a bare flag, `--no-<flag>`, and the short
  aliases meaning what they mean, and what keeps
  `aponia new --dry-run app` reading `app` as the project name. The same
  declaration makes the parser coerce an attached value, so `--dry-run=abc`
  arrived as `dryRun: false` and the guard rejecting a value was unreachable.
  `assertNoAttachedValue` therefore rejects the `--<flag>=<value>` and
  `-<alias>=<value>` spellings before `parseCliArguments` runs, through the same
  `readBooleanFlagValue` the parsed options go through, and `valueLessOptions` is
  the single list both the declaration and the pre-scan read. Extend that list,
  not a second one. `src/flag-values.spec.ts` locks the rejection and the
  position-independence.
- Requested module registration is never skipped silently. When a schematic has
  a registration kind and `--skip-import` was not passed, a target module that
  cannot be found is a plain `Error` raised before any file is written, and the
  message names `--skip-import` as the opt-out. Module lookup stays inside the
  configured source root; do not widen it to match the generated path.
- Absolute paths and traversing paths are rejected in
  `generation/component-names.ts`.
- `generation/controller-invokers.ts` emits what it can prove and declines the
  rest, reporting why. A declined handler stays on the platform's own compile
  path, so a partially generated application is a supported state. Emitted
  entries are keyed by the handler's property key, never by route index: an
  invoker depends only on the handler, and the runtime's metadata order does not
  match a source walk when decorators are stacked. A `@Context()` that names one
  property is emittable — the read is `context["property"]`, off the context
  itself, exactly as the runtime's compiled binding reads it — while a
  `@Context()` that takes the whole context still declines, because no generated
  module can name its type.
- The emitted module exports one artifact holding the invokers beside the
  AponiaJS version from `version.ts` and the Elysia version resolved from the
  project, because the platform refuses an artifact built by another release and
  compiles every route itself instead. It also exports the frozen
  `generatedInvokerStageOrder`, the single-pass stages in the order every
  invoker runs them, which `checkGeneratedInvokerContract` in
  `@aponiajs/compiler` proves against the emitted source. The Elysia lookup is best-effort: it
  resolves through `Bun.resolveSync` from the project root and records `null`
  when nothing resolves, so `aponia build` still runs on a checkout that has not
  been installed. Keep `ControllerInvokerProvenance` and the platform's
  `AponiaInvokerArtifact` in step by hand, the same way the route parameter
  kinds are kept in step.
- The emitted module has to be assignable to `AponiaApplicationOptions`
  `["invokers"]` and readable by the application's own `check`, because it is
  committed source rather than a build output. Two consequences hold it there.
  Its invoker map is keyed `ClassToken<unknown>` and its invokers declare the
  context parameter `never`, which is what the platform's option accepts — a
  type import from `@aponiajs/common` for the first, and the platform's own
  `never` contract for the second. Each emitted argument is asserted to
  `Parameters<Controller["method"]>[index]`, the annotation the application
  wrote: a guarded property read leaves `undefined` in the alternative and a
  parameter no decorator named is passed `undefined`, and both are exactly what
  the platform's own binding passes, so the annotation is the application's
  promise about its own handler rather than something this emitter can prove.
  `src/generation/controller-invokers.spec.ts` pins the assertion and the token import.
- `generation/descriptor-emitter.ts` always writes a parameter's `property`,
  as the literal `undefined` when the decorator named none. The platform's
  metadata requires the field, so omitting it makes the generated module fail
  the application's own type check; the runtime reads the same `undefined`
  either way.
- `generation/descriptor-emitter.ts` carries a route's enhancers into the
  emitted plan as `guards`, `interceptors`, and `filters`, each written only
  when its list is non-empty, resolved through `generation/source-imports.ts`
  exactly as a provider token is. Writing a field only when non-empty is what
  keeps an enhancer-free route byte-identical to what the emitter wrote before
  it knew about enhancers, which is what keeps the starter's committed
  `descriptors.generated.ts.tmpl` unchanged. An enhancer class the controller's
  file cannot name, and an enhancer argument the analysis could not read, both
  decline the route and sink its module, because a route emitted without a class
  the application declared would run fewer enhancers than the decorated one — the
  authorization-bypass shape this carriage exists to remove. The order is the one
  the runtime runs: `packages/platform-elysia/src/routing/route-compiler.ts`'s
  `mergeEnhancerMetadata` joins the class scope and the handler scope with guards
  and interceptors outward-in and filters most-specific-first, and the emitter
  states that joined list because a declared plan carries one list where a
  decorated controller has a class to ask per scope.
- `bundler/aponia-build-plugin.ts` is a thin seam over `generateInvokers`, not a
  second generator: it passes `cwd` and `project` through and prints
  `generation/build-report.ts`. Anything the plugin needs to do differently
  belongs in the generator, so `aponia build` and a bundle cannot drift apart.
  It runs in Bun's `onStart` hook because that is the only hook Bun awaits before
  it resolves the first import: `onLoad` is reached only after resolution has
  already failed on the missing module, `onResolve` sees one specifier at a time
  and cannot know which generated names to produce, and `onEnd` runs after
  everything. `bun build` on the command line takes no plugin flag, which is why
  registration is a script that calls `Bun.build`. The plugin's return type is
  the ambient `Bun.BunPlugin`: `bun-types` declares it in the global namespace and
  exports no matching name from the `"bun"` module, so importing it would be
  re-emitted into this package's declarations and fail the declaration build.
  Registration is opt-in, and a build that does not register the plugin must
  behave exactly as it did before.
- A generation failure rejects the build rather than being reported and skipped.
  `generateInvokers` writes nothing unless it completes, so the previous
  artifact is still on disk; a build that continued would bundle it, which is
  what the artifact's version stamp exists to catch. The plugin surfaces the
  generator's own error, which already names the declaration to change.
- `aponia build` only reads source: it never runs the application, so a
  controller that only exists after a side effect is invisible to it. It
  regenerates `<sourceRoot>/invokers.generated.ts`,
  `<sourceRoot>/descriptors.generated.ts`, and
  `<sourceRoot>/routes.generated.ts` in place on every run and reports each
  as `UPDATE` rather than refusing an existing target, which is the one place
  this package's change lines do not mean "did not exist before". A descriptor
  module left behind after a module was renamed is stale until the next build,
  and nothing here prunes it — but it cannot boot the module the application no
  longer declares: the platform looks up the declaration for the root module the
  application named, and a renamed root has none, so the artifact is refused and
  the decorated graph answers instead.
- `generation/descriptor-emitter.ts` emits the module graph as data:
  `defineModule` from `@aponiajs/common`, `defineControllerRoutes` and
  `defineWebSocketGateway` from `@aponiajs/platform-elysia`, which is what
  makes an application able to boot without lowering decorated classes. It never
  calls Elysia's route API or `application.ws()` — those stay in the platform, and
  a generated route or gateway reaches them through its declared plan. The import
  block it writes has two parts and they are not merged: first one line per
  package supplying a helper the module's body calls, then one line per name the
  copied application expressions read, deduplicated among themselves. A copied
  expression reading from a helper's own package therefore adds a second import
  line from that package, which is expected rather than a duplicate to merge. It
  exports `moduleDescriptorArtifact`, a frozen record of descriptors keyed by
  module class name beside the release the file was built by — the descriptor half
  of what the invoker module records, kept in step with the platform's
  `AponiaModuleDescriptorArtifact` by hand. The platform refuses that artifact
  whole when the release disagrees, when it holds no module record, or when it
  holds no descriptor for the root module the application named, and lowers the
  decorated root instead: substituting a graph is a whole-artifact decision, so
  nothing here has to make a per-module one. An `imports` entry that names a
  `definePlugin(...)` value bound to a `const` is imported by name and mounted
  as-is: the value is a frozen module import already, so replaying the call
  would build a second plugin under the same key. A binding its file keeps
  private, or a name two bindings share, declines the module instead.
- A module is emitted whole or not at all. A module whose collections could not
  be read, whose controller or provider dependencies could not be reduced to
  importable tokens, whose route or schema slot could not be copied, or whose
  name two classes share is left out of the generated module and reported as a
  `DECLINED` line by `runCli`. A controller is declared whole too, so one declined
  route sinks the module that declares it: emitting the controller without the
  route would leave the application answering the platform's 404 where it used to
  answer with the handler.
- `generation/descriptor-emitter.ts` reads the analysis rather than re-deriving
  it, and the one place the two must agree is what disqualifies a module. The
  collections' own reasons live in `AnalyzedModule.collectionUnreadable`, which
  also repeats the reason each unreadable element carries; `unreadable` adds the
  module class's constructor reasons, which nothing consults because the
  container never builds a module class. A controller's or provider's own
  `unreadable` list is consulted, and it is what catches a class that declares no
  constructor but extends one: the analysis reports no dependency entries for it
  at all, and the runtime reads the same inherited `design:paramtypes`.
- A copied expression is copied verbatim, which is what the runtime does with it
  too: `compileProvider` passes a non-function provider through unchanged, so a
  `provideValue(...)` call or a factory result is the same value in generated
  source once the names it reads are imported. The emitter imports every name an
  expression reads, resolved through `generation/source-imports.ts`, and declines
  the declaration when a name is not an import or an export of the file it was
  written in — never a guess at what the name meant there.
- `generation/source-imports.ts` is the single rule for "could a generated module
  name this?": a file's imports, its exports, and what one expression reads.
  `parseSourceExpression` parses expression text with the shared in-memory
  project and unwraps the parentheses it wraps the text in, because callers ask
  what the text itself is.
- `aponia build` no longer leaves either of the two decorator reads it used to
  leave behind. A schema slot that names a `@Validation()` model is emitted as
  the validator that model declared, so bootstrap never resolves a model class
  while a route mounts; a gateway is emitted as a
  `defineWebSocketGateway(...)` provider carrying the plan bootstrap would
  otherwise have reflected off `useClass`. What remains is exactly what the
  build did not touch: a module it declined still boots from its own decorators,
  and so does an application that does not pass `moduleDescriptorArtifact` — or
  passes one the platform refuses.
- The two exceptions are stated rather than papered over, because both are
  reachable in ordinary projects. A slot whose model class name two
  `@Validation()` classes share cannot be resolved — `add()` drops an ambiguous
  name from `validationByName` — so the slot is copied verbatim, naming the class
  and leaving the run-time model read in place for that route. A validator that
  reads a binding the model file neither exports nor declares as a `const` is
  declined with a reason instead, and its module boots from decorators.
- `generation/module-descriptors.ts` folds a model file's own module-private
  `const` declarations into the validator it reports, recursively, and reports a
  cycle among them rather than following it. Only `const` qualifies: a `let` or a
  `var` can be reassigned after the decorator ran, so its initializer is not
  necessarily the value the validator read. Folding is the analysis's job
  because it is a fact about one file; whether the resulting expression is one
  another file can name is the emitter's, which asks it with
  `readExpressionImports` against the model file's own imports.
- All three emitters are covered in the Bun lane only.
  `src/generated-invokers.integration.spec.ts` and
  `src/generated-descriptors.integration.spec.ts` reach
  `@aponiajs/platform-elysia` on purpose: they are the only places the emitters
  and the runtime that consumes their output meet, and they assert the acceptance
  criterion for each — an application booted from a generated module answers
  exactly as one booted from its decorated classes. The descriptor pair is
  asserted twice, because a generated application takes neither reading alone:
  once by booting the emitted descriptor directly, and once by naming the
  decorated root and passing the artifact through the option the platform
  resolves it with. No Vite+ conformance case is
  warranted for them: the generated modules call platform contracts the
  conformance lane already covers, and what these tests add is CLI-internal
  analysis with no public type or runtime behavior of its own.
- `tsconfig.json` maps `@aponiajs/*` to workspace sources. Without it, a fixture
  written under `src/` resolves those names through a package `dist` that may
  be stale or absent — the CI test lane installs and runs without building — so a
  fixture would silently exercise an older build. This is a test affordance only,
  apart from the one stated exception: the package's own source imports
  `@aponiajs/common` for the diagnostic formatter alone (see the guide's
  introduction); every other runtime import stays in fixtures.
- `tsconfig.json` also declares `experimentalDecorators` and
  `emitDecoratorMetadata`, which is what makes the package-scoped lane the root
  guide documents (`bun run --filter @aponiajs/cli test`) agree with the root
  lane. Bun selects the transpiler configuration from the **process cwd**, so
  without them this package's integration tests, which boot decorated
  applications, transpiled decorators with stage-3 semantics: the route plan came
  out empty and every request answered `404` with nothing thrown. The options are
  declared in every package's `tsconfig.json`, not only this one, because nothing
  marks which package's fixtures will boot a decorated application next;
  `scripts/toolchain-config.spec.ts` holds that. `tsconfig.build.json` is a
  separate file rather than an extension of this one, so neither option reaches
  the published bundle.
- The build must not read those mappings. `vite.config.ts` points `pack` and its
  declaration step at `tsconfig.build.json`, which is `tsconfig.json` without
  `paths`; with them the declaration emitter follows the mappings into the other
  packages and writes a `.d.ts` beside every source file it finds — 52 of them,
  which the source-layout guard then rejects and a `git add -A` will commit.
- Generated applications follow Nest's flat starter layout; later resources
  belong in `src/<resource>/`.
- Generated applications and packages write `AGENTS.md` as the real guide and
  `CLAUDE.md` and `GEMINI.md` as relative symlinks to it. The alias list lives
  once in `generation/file-writer.ts`; extend it there rather than adding a
  second spelling.
- The application starter registers the build plugin. `bun run build` runs
  `scripts/build.ts`, which bundles through `Bun.build` with
  `buildPlugin()`, so both generated modules are rewritten before the
  bundler resolves the entrypoint that would read them. `@aponiajs/cli` is a
  starter devDependency for that, and the packed lane installs it into the
  generated project.
- The starter registers `@aponiajs/devtools` in `AppModule`'s `imports` through
  `DevtoolsModule.forRoot(...)` with literal options. A registration is recorded
  when the build can read it — literal options, or an async registration with
  `useFactory`, `useClass`, or `useExisting` — and replayed in the generated
  module, so the committed descriptor artifact serves that root. A registration
  the build cannot record still declines the root, and the boot lowers the
  decorated graph instead and still mounts the surface. That is the trade the
  module registration makes; mounting a plugin value through
  `AponiaFactory.create`'s `plugins` option keeps the root declarable but leaves
  the surface outside the graph, so nothing about it reaches `compileRootModule`,
  inspection, or a generated artifact. `src/starter-artifact-freshness.spec.ts`
  and the packed lane's startup-line assertion are the two guards that notice
  which graph served a generated application. `@aponiajs/devtools` is a starter **dependency** —
  `src/main.ts` imports it at run time — while `@aponiajs/cli` stays a
  devDependency.
- The starter's own devtools choices, none of which the framework makes for it:
  the surface is off unless `APONIA_DEVTOOLS=true`, and it is served on the
  application's own port under `/__devtools` — the address `src/main.ts` already
  hands to `listen`. Those two are stated in the template's `AGENTS.md`,
  `README.md`, `.env.example`, and `src/app.module.ts`. The third choice is the
  logger: `src/main.ts` hands the **same** object to `AponiaFactory.create` and
  `src/app.module.ts` hands it to `DevtoolsModule.forRoot`, which is what makes
  `/__devtools/logs` carry the boot's own lines, and it is stated in the
  template's `AGENTS.md`, `README.md`, and `src/main.ts` — not in `.env.example`,
  which carries environment values and no logger.
- `--no-observe` removes the devtools registration, its dependency, and every
  generated file that described it. `generation/no-observe-documentation.ts`
  rewrites the README, the agent guide, `llms.txt`, `.env.example`, and the
  logger's own comment, and removes the guide's devtools heading. A template edit
  that moves one of those blocks throws by name rather than writing documentation
  for a module the project does not mount, and the generator's Bun case asserts
  that no generated file mentions the surface.
- The starter commits the three generated modules and `src/main.ts` adopts
  the invokers and descriptors artifacts, so a freshly generated application
  serves through generated route invokers and boots from the declared module
  graph before any build has run, and its route map is what a typed client
  reads.
  `bun run dev`, `bun start`, and `bun test` therefore work on a checkout that
  has never been built, and now run with the optimization rather than without it.
  The entrypoint goes on naming the decorated `AppModule` and lets the platform
  decide which graph serves it, which is what keeps the fallback intact: a build
  that declined the starter's module, or a checkout whose artifact was written by
  another release, boots the decorated graph rather than failing. The template
  holds them as `src/invokers.generated.ts.tmpl`,
  `src/descriptors.generated.ts.tmpl`, and `src/routes.generated.ts.tmpl`,
  which is what gives each module its `{{APONIA_VERSION}}` stamp back on render.
  The framework stamp is the one field that must be substituted rather than
  literal: the runtime compares it with the release that is running, so a literal
  version would make every artifact a fresh application ships refuse itself. A
  build reports all three as `UPDATE`, which is the one place this package's change
  lines do not mean "did not exist before".
- `src/starter-artifact-freshness.spec.ts` regenerates the starter's own
  sources and fails when what it produces differs from the committed modules.
  That guard protects the optimization rather than safety: a stale artifact is
  refused by `routing/invoker-artifact.ts` and
  `modules/module-descriptor-artifact.ts` and costs a cold start, so losing it is
  silent. The comparison normalizes `elysia` and nothing else, because that field
  is resolved from what the project has installed — a fact about the machine —
  while the framework stamp, the invokers, and the module graph are decided here.
- `generation/generated-source-formatter.ts` is the only place generated source
  is laid out, and it calls a formatter rather than imitating one. The emitters
  used to hand-wrap their own output and drifted from `oxfmt`; the committed
  modules are read by the application's own `vp check`, so a layout that is
  merely close fails.
- `@aponiajs/cli` declares `oxfmt` as a runtime dependency, at an **exact**
  version. Owning the formatter rather than reaching through `vite-plus` or
  hoping to find one is deliberate: this package formats the code it generates,
  so it needs the formatter the way it needs `ts-morph`. The version is pinned
  rather than ranged because the layout of a committed module has to be a
  property of this package and the sources it read, not of which release
  resolved on the machine that ran the build; a range would let the same sources
  produce different bytes on someone else's install, which is the drift this
  seam exists to remove. `src/generation/generated-source-formatter.spec.ts` asserts the
  manifest entry is an exact version, and
  `src/starter-artifact-freshness.spec.ts` is what notices when the pinned copy
  and the project's copy stop agreeing on the layout.
- That dependency is the fallback, not the first choice. A project's own
  `vite-plus/fmt` is preferred whenever the project has installed `vite-plus`:
  that is the copy whose `vp check` will read the file, so it stays the authority
  even when it is a release this package never saw, and its `fmt` entry is a
  re-export of this same `format`, so preferring it is not a second opinion.
  `Bun.resolveSync` answers from Bun's global install cache when a directory has
  no `node_modules`, which is why the project is only asked when it installed the
  package itself: the cache holds unrelated releases, and formatting with one
  writes a file the project's own check rejects. A checkout where neither copy
  loads is not an error — the emitters' output is valid TypeScript, so both
  modules are still generated, in the layout the emitter wrote them.
- `aponia build` writes what the formatter returns, and a formatter that cannot
  parse the emitted source throws rather than writing it out unformatted. That is
  a fault in this package, not in the project being built, and the message names
  the file.
- The earlier finding that this wiring broke the packed lane named the wrong
  cause, and the corrected one matters: the generated application's `check` does
  **not** type-check the packed CLI's `src/`. The CLI ships `src/` because
  `bin/aponia.ts` imports it, but a consumer never reads it, because a check
  excludes `node_modules`. What failed was a second copy Bun had staged under the
  project's own `BUN_TMPDIR` — `<project>/.tmp/.<hash>.cli/src/...` — which
  `vp check` walks precisely because it is not `node_modules`. The lane now keeps
  `BUN_TMPDIR` outside every directory it runs a check in, so where the lane
  stages a packed workspace cannot reach a consumer's check. That is a lane
  detail and stays in the lane: no starter ignore glob may name a test lane.
  `bun run test:generated-app` is the acceptance test for the wiring — the packed
  CLI's plugin runs inside a generated application's real build, reports `UPDATE`
  for both modules, and that application's own `check`, `test`, `test:e2e`, and
  bundle all pass. It also boots `src/main.ts` before the build and `dist/main.js`
  after it, and reads each server's startup log for the line that reports the
  declared graph served it, because a starter that shipped the modules but never
  handed them over would pass every other assertion in that lane — the answer to
  `GET /` is the same either way.
- A REST CRUD resource emits `<name>.model.ts` with separate `@Validation`
  classes for create bodies, update bodies, and shared path parameters.
  Controllers and services consume those classes directly, and REST CRUD does
  not emit DTO files. Non-REST transports retain their DTO or input scaffolds.
- Gateway schematics emit `@WebSocketGateway()` classes and register them as
  providers. WebSocket CRUD resources use stable
  `<resource>.create|findAll|findOne|update|remove` message events and
  `@MessageBody()` bindings; keep REST and GraphQL output unchanged.
- Guard, interceptor, filter, middleware, and pipe schematics register in
  `providers` beside the gateway, and the files they emit are correct as written:
  `@Injectable()`, and the `implements` clause for the contract each satisfies —
  `CanActivate`, `Interceptor`, `ExceptionFilter`, `AponiaMiddleware`,
  `PipeTransform` — and `@Catch()` on a filter. A scaffold that omits any of them
  is a class the application cannot boot, since an enhancer naming a class the
  graph cannot reach fails the mount with `MISSING_PROVIDER`.
- Documentation wording is guarded: `scripts/documentation.spec.ts` requires
  `bun add --global @aponiajs/cli` and forbids `bunx aponia` across `README.md`,
  `docs/tooling/cli.md`, `docs/reference/packages.md`, and this package's README.
- `generation/controller-routes.ts` is pure source analysis: it parses a
  controller file with `ts-morph`, emits nothing, and returns frozen data in
  declaration order. It recognizes only decorators the same file imports from
  `@aponiajs/common`, following named-import aliases and namespace imports, so a
  same-named decorator from another package is never picked up. It repeats that
  package's `RequestMethod` and `RouteParameterKind` unions locally because this
  package does not depend on the runtime packages; keep both in step by hand.
  Only decorated parameters appear in its output, because the runtime's
  whole-context fallback for undecorated parameters is applied while mounting
  routes. Arguments it cannot read statically and a parameter decorator on
  anything but a method parameter throw a plain `Error`.
- `generation/controller-routes.ts` also reads `@UseGuards()`,
  `@UseInterceptors()`, and `@UseFilters()` at the controller class's own scope
  and at each handler's, and reports the joined list per route. A class reference
  is the only argument shape it reads; any other argument — a computed value, a
  factory call, a spread — is reported in the route's `enhancers.unreadable`
  rather than dropped. The join is `route-compiler.ts`'s `mergeEnhancerMetadata`
  repeated by hand: guards and interceptors put the class's own declarations
  first, filters put the handler's first, and a stacked decorator is read
  bottom-up because that is the order the runtime applies it in.
- `generation/module-descriptors.ts` is the same kind of analysis for the module
  authoring surface: it reads one file's `@Module()`, `@Injectable()`,
  `@WebSocketGateway()`, and `@Validation()` classes and reports what each
  declares, including the constructor dependencies `@Inject()` names by parameter
  index and the declared parameter types for the rest, a gateway's handlers with
  their parameter bindings, server properties, payload limit, handshake guards,
  origin allowlist, idle timeout, ping policy, and each model's validator. It
  emits nothing. It repeats `controller-routes.ts`'s recognition rule — and its
  binding lookup — rather than sharing it, because that file's copy is private to
  it; keep the two in step by hand.
- A declaration the analysis cannot read statically is reported, never dropped: a
  module whose options are not an object literal, a collection that is not an
  array literal, a spread or computed key, a token that is not a reference, a
  string literal, a `Symbol.for(...)` call, or a `createToken(...)` call, a
  gateway path built at run time, a gateway
  event or message property that is not a string literal, a member whose name is
  not a plain property key, a class whose constructor dependencies come from a
  base class in another file. A class declaration's `unreadable` list repeats the
  reason each unreadable entry and dependency carries; a module splits that list
  in two, because a generated module declares the collections and nothing about
  the module class — `collectionUnreadable` for the collections, `unreadable` for
  those plus the module class's own constructor reasons. An omission is therefore
  never mistaken for a declaration with nothing in it, and a module that boots
  perfectly well is not declined for a constructor the container never runs. A
  plain `Error` is reserved for a decorator whose arguments contradict its
  documented signature and for an empty gateway path, which the runtime rejects
  too.
- A controller or route carrying `@Serialize()` is reported as unreadable, so
  the build declines that module and the application boots from its decorators.
  Generated descriptors do not carry serializers yet; dropping one silently
  would change the response contract.
- A controller or route carrying `@Version()` is reported as unreadable for the
  same reason: generated descriptors do not carry a version prefix yet.
- A controller or route carrying `@Sse()` is reported as unreadable for the same
  reason: generated descriptors do not carry an SSE route yet.
- A controller or route carrying `@Deprecated()` is reported as unreadable for
  the same reason: generated descriptors do not carry a deprecation policy yet.
- `generateLibrary` emits a private workspace package by default and a
  publishable package with `--publish`. The publishable form carries `exports`,
  `files`, `publishConfig`, both test lanes, `aponia.library.json`, `llms.txt`,
  and `AGENTS.md`. `aponia library check` validates the package and library
  contracts without writing files.
- `generatePlugin` shares that scaffold with `generateLibrary`; the package
  kind, the `plugin` keyword, and its neutral contribution files differ. A
  plugin writes `src/<name>.controller.ts` and `src/<name>.policy.ts`, registers
  the controller, its options, the service, and the `provideHttpPolicyAsync`
  policy in `providers`, and declares the `http` capability with
  `requirePlatformCapabilities("<name>", ["http"])`. Its source imports no
  platform package and no HTTP runtime, and `aponia.library.json` states no
  `platforms` array; a native mount belongs in a separate `adapter` library,
  never in a plugin. The generated tests resolve the service, the controller,
  and the policy from `compileRootModule` plus `createContainer` without booting
  an HTTP runtime.
- Both package kinds use the same Nest-style registration surface:
  `forRoot(options)` and `forRootAsync({ imports, inject, useFactory })`
  returning a `DynamicModule`. A plugin's contribution is neutral, so it does
  not change with the factory's value. Keep the two emitters in
  `workspace-generators.ts` sharing one template builder rather than forking a
  second scaffold.
- `plugin` is a package schematic like `library`: it is not a component, it has
  no module registration, and `--kind plugin` gives `aponia library new` the
  standalone form. The flag is rejected with any other `library` action.
- `src/contracts/framework-contract.ts` is the machine-readable framework
  contract `aponia manifest` prints. `scripts/framework-contract.spec.ts`
  guards it against the error union, metadata keys, published packages, route
  slots, schematics, lifecycle hooks, decorators, and workspace version.
- `src/agent/` owns `aponia agent init`: the guidance installer writes the
  marker block, the client skill files, and the alias symlinks, and it exposes
  no command execution surface.
- `initAgent` writes an Aponia marker block to `AGENTS.md`, creates
  `CLAUDE.md` and `GEMINI.md` as relative symlinks to it when they are absent,
  and writes selected client skill files. It is idempotent, preserves user
  content outside the marker, and never replaces an existing alias file.
- `src/library/catalog.ts` is the curated library catalog. Every `official`
  entry must name a published workspace package; the guard spec enforces that,
  and the same data backs `aponia library search`.

## Tests

`src/**/*.spec.ts` under Bun. `test/generated-application.e2e-spec.ts` packs the CLI and
boots a generated application; it is slow and excluded from the default lanes,
so run it with `bun run test:generated-app` when templates or manifests change.
