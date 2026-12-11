# Repository Guidelines

This repository **is** the AponiaJS framework, not an application built with it.
Changes here become published npm packages, so treat every edit as public API
work: contracts first, escape hatches preserved, versions synchronized.

## Mandatory Per-Turn Policy Loading

At the start of every agent turn in this repository, before planning, editing,
or running repository commands:

1. Read this `AGENTS.md` completely.
2. Read [`RULES.md`](./RULES.md) completely and apply every repository-wide
   coverage and coding-style rule.
3. Read the owner-specific `AGENTS.md` next to every area that will be changed.

Repeat this sequence on every turn. Do not rely on memory from a previous turn,
a prior summary, or an earlier session. No repository change is complete unless
it satisfies both this guide and `RULES.md`.

## Project Structure & Module Organization

Bun workspace. Framework packages live in `packages/`:

| Package                     | Owns                                                                                                                | Runtime dependencies                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `@aponiajs/common`          | Decorators, contracts, tokens, providers, errors, WebSockets                                                        | `reflect-metadata`, `@standard-schema/spec`, `semver`; `typebox` type-only                       |
| `@aponiajs/compiler`        | Build-time compiler: DI plans, generated-invoker contract                                                           | — (no runtime dependency)                                                                        |
| `@aponiajs/lifetimes`       | Scoped lifetimes, borrow views, typestate, linear consumption                                                       | `common`                                                                                         |
| `@aponiajs/client`          | Eden-style typed client from a generated route map, identical on Elysia, Hono, and H3 (Node/Deno parity unverified) | `common`                                                                                         |
| `@aponiajs/core`            | Module graph, visibility rules, dependency injection                                                                | `@aponiajs/common`                                                                               |
| `@aponiajs/cache`           | Bounded application cache, TTL, pluggable store                                                                     | `common`                                                                                         |
| `@aponiajs/compression`     | Brotli/gzip response compression, threshold negotiation                                                             | `common`                                                                                         |
| `@aponiajs/events`          | Typed in-process events, ordered handlers, listeners                                                                | `common`, `reflect-metadata`                                                                     |
| `@aponiajs/http`            | SSRF-safe outbound HTTP, timeouts, bounded responses                                                                | `common`, `@standard-schema/spec`, `ipaddr.js`                                                   |
| `@aponiajs/rate-limit`      | Fixed-window request limiting, guard, store                                                                         | `common`, `platform-elysia`                                                                      |
| `@aponiajs/security`        | Security headers and signed double-submit CSRF                                                                      | `common`                                                                                         |
| `@aponiajs/session`         | Signed session cookies, session service, bounded store                                                              | `common`                                                                                         |
| `@aponiajs/auth`            | JWT authentication, guards, refresh rotation, revocation                                                            | `common`, `jose`                                                                                 |
| `@aponiajs/queue`           | In-process job queue, retries, dead letters, outbox                                                                 | `common`, `lifetimes`                                                                            |
| `@aponiajs/database`        | Drizzle boundary, repositories, SQL migrations                                                                      | `common`, `lifetimes`, `drizzle-orm`                                                             |
| `@aponiajs/microservices`   | Message patterns, CBOR client/server, optional broker adapters                                                      | `common`, `cborg`; optional broker SDK peers                                                     |
| `@aponiajs/view`            | Blade views, components, props, slots, and shared data                                                              | `common`                                                                                         |
| `@aponiajs/serverless`      | AWS Lambda, Azure Functions, Google Cloud Functions, and Web Fetch adapters for an application                      | —                                                                                                |
| `@aponiajs/nitro`           | Nitro delivery adapter for an application                                                                           | `serverless`, peer `nitro`                                                                       |
| `@aponiajs/cloudflare`      | Cloudflare Workers delivery with Durable Object gateways                                                            | `common`, `core`                                                                                 |
| `@aponiajs/platform-elysia` | Elysia adapter, HTTP routes, WebSocket gateways, plugins                                                            | `common`, `core`; peer `elysia`, `typebox`                                                       |
| `@aponiajs/platform-h3`     | AponiaJS on the H3 runtime                                                                                          | `common`, `core`; peer `h3`, `crossws`                                                           |
| `@aponiajs/platform-hono`   | AponiaJS on the Hono runtime                                                                                        | `common`, `core`; peer `hono`                                                                    |
| `@aponiajs/platform-node`   | AponiaJS on the native Node `http` runtime                                                                          | `common`, `core`; optional peer `ws`                                                             |
| `@aponiajs/platform-deno`   | AponiaJS on the native Deno `Deno.serve` runtime                                                                    | `common`, `core`                                                                                 |
| `@aponiajs/cli`             | `aponia new` and `aponia generate` schematics                                                                       | `@aponiajs/schematics`, `change-case`, `ts-morph`, `yargs-parser`, `inflection`, `oxfmt` (exact) |
| `@aponiajs/schematics`      | The Nest-shaped schematic collection `aponia-cli.json` names                                                        | `change-case`, `inflection`                                                                      |
| `create-aponia`             | `bun create aponia` entrypoint into the same generator                                                              | `@aponiajs/cli`                                                                                  |
| `@aponiajs/cron`            | Scheduled jobs declared in a module, from validated config                                                          | `common`, `croner`                                                                               |
| `@aponiajs/cors`            | Cross-origin policy declared in a module, from validated config                                                     | `common`                                                                                         |
| `@aponiajs/devtools`        | Opt-in devtools served by the running application itself                                                            | `cli`, `common`, `core`                                                                          |
| `@aponiajs/graphql`         | GraphQL endpoint served in a module, from validated config                                                          | `common`, `graphql-yoga`; peer `graphql`                                                         |
| `@aponiajs/mcp`             | Model Context Protocol endpoint mounted from the official SDK                                                       | `common`, `@modelcontextprotocol/server`; peer `elysia`, `hono`, `h3`, `zod`                     |
| `@aponiajs/testing`         | Test application builder, provider overrides, teardown                                                              | `common`, `core`, `platform-elysia`; peer `elysia`                                               |
| `@aponiajs/openapi`         | OpenAPI document served for an application's routes                                                                 | `common`, `core`                                                                                 |
| `@aponiajs/config`          | Nest-style `.env`, namespaces, and validated config                                                                 | `common`                                                                                         |
| `@aponiajs/cqrs`            | `CommandBus`, `QueryBus`, `EventBus`, `@Saga`, `AggregateRoot`                                                      | `common`                                                                                         |
| `@aponiajs/mapped-types`    | `PartialType`, `PickType`, `OmitType`, `IntersectionType`                                                           | `common`, `typebox`                                                                              |
| `@aponiajs/serve-static`    | Static file and SPA serving via `ServeStaticModule`                                                                 | `common`                                                                                         |
| `@aponiajs/terminus`        | `TerminusModule`, `HealthCheckService`, health indicators                                                           | `common`                                                                                         |
| `@aponiajs/metrics`         | Zero-dep Prometheus metrics, HTTP histograms, runtime gauges                                                        | `common`                                                                                         |
| `@aponiajs/opentelemetry`   | Opt-in OpenTelemetry tracing, W3C propagation, server spans                                                         | `common`, `@opentelemetry/api`                                                                   |
| `@aponiajs/idempotency`     | `Idempotency-Key` deduplication, conflict guard, replay                                                             | `common`                                                                                         |
| `@aponiajs/redis`           | Redis client and distributed stores for cache/auth/rate-limit/cron                                                  | `common`; optional peer `redis`                                                                  |
| `aponiajs`                  | Reserved public facade, private and unpublished                                                                     | —                                                                                                |

Supporting directories: `examples/` for executable examples, `docs/` for
published documentation, `scripts/`
for release and documentation guards, `packages/cli/templates/` for generated
application sources.

Package source stays in `src/`. Bun tests live in `packages/*/src/**/*.spec.ts`,
Vite+ conformance tests in `packages/*/test/*.conformance.ts`, CLI end-to-end
in `packages/cli/test/*.e2e-spec.ts`. Generated applications follow Nest's flat starter
layout; later resources belong in `src/<resource>/`.

Framework package source is domain-first and Nest-shaped. `src/index.ts` is the
only public barrel; implementation files live under owner directories such as
`routing/`, `scanner/`, `injector/`, or `generation/`, and each file carries the
Nest kind suffix it implements: `.module.ts`, `.controller.ts`, `.service.ts`,
`.guard.ts`, `.interceptor.ts`, `.pipe.ts`, `.filter.ts`, `.middleware.ts`,
`.gateway.ts`, `.strategy.ts`, `.decorator.ts`, `.dto.ts`, `.entity.ts`,
`.repository.ts`, `.provider.ts`, `.providers.ts`, `.accessor.ts`, and
`.explorer.ts`. One Nest kind per file; a file exporting two kinded classes is
split. Type-only contracts live in `interfaces/<name>.interface.ts` beside the
domain that owns them, not in a package-wide `types/` directory; a `*.types.ts`
file remains only where the mirrored Nest package has one. Constants use
`*.constants.ts` only when runtime and type modules both need the same value.
Keep tests at their documented flat paths because the Bun test glob depends on
that layout: `src/**/*.spec.ts` beside the source under test,
`test/*.conformance.ts` for the Vite+ lane, and `test/*.e2e-spec.ts` for a lane
that needs a live dependency. `scripts/source-layout.spec.ts` guards these
boundaries.

The workspace builds and publishes from `src/`; the surveyed official packages
themselves build from `lib/`. Mirror the naming and folder shape, not the build
root, and keep the deviation stated in `docs/build/migrating-from-nest.md`.

`AGENTS.md` is the real file; `CLAUDE.md` and `GEMINI.md` are symlinks to it.
The CLI writes the same aliases into generated applications and packages. Edit
`AGENTS.md`.

Every package and supporting directory carries its own `AGENTS.md` with the
invariants that apply there. Read this file first, then the one next to the code
being changed:

| Guide                                                              | Covers                                                                                         |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| [`packages/common`](./packages/common/AGENTS.md)                   | Decorators, descriptors, tokens, errors, logging                                               |
| [`packages/compiler`](./packages/compiler/AGENTS.md)               | Build-time compiler: DI plans, generated-invoker contract                                      |
| [`packages/lifetimes`](./packages/lifetimes/AGENTS.md)             | Scoped lifetimes, borrow views, typestate, linear consumption                                  |
| [`packages/core`](./packages/core/AGENTS.md)                       | Module graph, visibility, container                                                            |
| [`packages/cache`](./packages/cache/AGENTS.md)                     | The bounded application-cache package                                                          |
| [`packages/compression`](./packages/compression/AGENTS.md)         | The Brotli/gzip response-compression package                                                   |
| [`packages/events`](./packages/events/AGENTS.md)                   | The typed in-process event package                                                             |
| [`packages/http`](./packages/http/AGENTS.md)                       | The SSRF-safe outbound HTTP package                                                            |
| [`packages/rate-limit`](./packages/rate-limit/AGENTS.md)           | The fixed-window rate-limit package                                                            |
| [`packages/security`](./packages/security/AGENTS.md)               | The security headers and CSRF package                                                          |
| [`packages/session`](./packages/session/AGENTS.md)                 | The signed session cookie package                                                              |
| [`packages/auth`](./packages/auth/AGENTS.md)                       | The JWT authentication and authorization package                                               |
| [`packages/queue`](./packages/queue/AGENTS.md)                     | The job queue and transactional outbox package                                                 |
| [`packages/database`](./packages/database/AGENTS.md)               | The Drizzle database boundary, repositories, and migrations                                    |
| [`packages/platform-elysia`](./packages/platform-elysia/AGENTS.md) | Bootstrap, route mapping, native plugins, context types                                        |
| [`packages/platform-h3`](./packages/platform-h3/AGENTS.md)         | The H3 platform: host binding, factory, middleware                                             |
| [`packages/platform-hono`](./packages/platform-hono/AGENTS.md)     | The Hono platform: host binding, factory, middleware                                           |
| [`packages/platform-node`](./packages/platform-node/AGENTS.md)     | The Node platform: native listener, own router, `ws` gateways                                  |
| [`packages/platform-deno`](./packages/platform-deno/AGENTS.md)     | The Deno platform: native listener, own router, `upgradeWebSocket` gateways                    |
| [`packages/cli`](./packages/cli/AGENTS.md)                         | Schematics, templates, generated layout                                                        |
| [`packages/client`](./packages/client/AGENTS.md)                   | The typed client from a generated route map                                                    |
| [`packages/schematics`](./packages/schematics/AGENTS.md)           | The Nest-shaped schematic collection and its templates                                         |
| [`packages/create-aponia`](./packages/create-aponia/AGENTS.md)     | The `bun create aponia` entrypoint                                                             |
| [`packages/cron`](./packages/cron/AGENTS.md)                       | The scheduled-jobs plugin package                                                              |
| [`packages/cors`](./packages/cors/AGENTS.md)                       | The cross-origin plugin package                                                                |
| [`packages/devtools`](./packages/devtools/AGENTS.md)               | The opt-in devtools package, served by the application itself                                  |
| [`packages/graphql`](./packages/graphql/AGENTS.md)                 | The GraphQL endpoint package, served by its own registration                                   |
| [`packages/mcp`](./packages/mcp/AGENTS.md)                         | The MCP endpoint package, mounted from the official SDK                                        |
| [`packages/testing`](./packages/testing/AGENTS.md)                 | The test kit: test applications, provider overrides, teardown                                  |
| [`packages/openapi`](./packages/openapi/AGENTS.md)                 | The OpenAPI document package, served by its own registration                                   |
| [`packages/microservices`](./packages/microservices/AGENTS.md)     | Message patterns, CBOR client/server, optional broker adapters                                 |
| [`packages/view`](./packages/view/AGENTS.md)                       | Blade views, components, props, slots, and shared data                                         |
| [`packages/serverless`](./packages/serverless/AGENTS.md)           | AWS Lambda, Azure Functions, Google Cloud Functions, and Web Fetch adapters for an application |
| [`packages/nitro`](./packages/nitro/AGENTS.md)                     | Nitro delivery adapter for an application                                                      |
| [`packages/cloudflare`](./packages/cloudflare/AGENTS.md)           | Cloudflare Workers delivery, Durable Object gateways                                           |
| [`packages/config`](./packages/config/AGENTS.md)                   | Nest-style `.env`, namespaces, and validated config                                            |
| [`packages/cqrs`](./packages/cqrs/AGENTS.md)                       | `CommandBus`, `QueryBus`, `EventBus`, `@Saga`, `AggregateRoot`                                 |
| [`packages/mapped-types`](./packages/mapped-types/AGENTS.md)       | `PartialType`, `PickType`, `OmitType`, `IntersectionType`                                      |
| [`packages/serve-static`](./packages/serve-static/AGENTS.md)       | Static file and SPA serving via `ServeStaticModule`                                            |
| [`packages/terminus`](./packages/terminus/AGENTS.md)               | `TerminusModule`, `HealthCheckService`, health indicators                                      |
| [`packages/metrics`](./packages/metrics/AGENTS.md)                 | Prometheus metrics exposition, HTTP histograms, runtime gauges                                 |
| [`packages/opentelemetry`](./packages/opentelemetry/AGENTS.md)     | OpenTelemetry tracing, W3C propagation, and HTTP server spans                                  |
| [`packages/idempotency`](./packages/idempotency/AGENTS.md)         | `Idempotency-Key` deduplication, conflict guard, and replay                                    |
| [`packages/redis`](./packages/redis/AGENTS.md)                     | Redis client lifecycle and distributed store implementations                                   |
| [`packages/aponiajs`](./packages/aponiajs/AGENTS.md)               | The reserved, still-private facade                                                             |
| [`scripts`](./scripts/AGENTS.md)                                   | Release channel derivation and documentation guards                                            |
| [`docs`](./docs/AGENTS.md)                                         | The published documentation set and what guards it                                             |
| [`docs/learn`](./docs/learn/README.md)                             | The ordered chapters that teach the framework                                                  |
| [`examples`](./examples/AGENTS.md)                                 | Executable applications built with the framework                                               |

`scripts/agent-guides.spec.ts` keeps that list and the symlinks honest, and
`scripts/learning-path.spec.ts` keeps the numbered chapters in `docs/learn/`
contiguous, indexed, and chained.

## Build, Test, and Development Commands

- `bun install`: install workspace dependencies.
- `bun run example:basic`: run the minimal Elysia example on its configured port.
  Each other example has its own `example:<name>` script; `examples/README.md`
  lists them.
- `bun run build`: build every workspace package (`vp pack` per package).
- `bun test`: run the Bun suite across workspaces.
- `bun run test:coverage`: run the complete Bun lane and enforce the repository's
  98% line floor, a 95% function floor, and a 95% per-package line floor.
- `bun run test:vite-plus`: run the Vite+ conformance lane.
- `bun run test:examples`: run both example applications end to end. Bun's
  default glob skips `*.e2e-spec.ts`, so this script is how they reach CI.
- `bun run check`: Oxfmt, Oxlint, type-aware checking, and Markdown lint for
  the repository.
- `bun run doctor`: diagnose toolchain or package-manager problems.
- `bun run test:generated-app`: pack the CLI and boot a generated application.
- `bun run version:patch|minor|major`: bump every manifest, refresh the lockfile,
  sync version references, and verify release consistency.

Narrower runs:

- `bun test packages/core/src/core.spec.ts`: one Bun test file.
- `bun test -t "resolves exported providers"`: one Bun test by name.
- `bun run --filter @aponiajs/cli test`: one package's Bun suite.
- `vp test packages/core/test/core.conformance.ts`: one conformance file.
- `bun test scripts/documentation.spec.ts`: validate CLI documentation wording.

Use Bun exclusively for documented commands, runtime, and package management.
Keep internal Vite+ configuration behind Bun package scripts.

## Architecture

### Two authoring layers

Decorators are a thin metadata surface; the runtime consumes immutable
descriptors. Understanding this split is required before touching framework code.

`@Module`, `@Controller`, `@Injectable`, `@Inject`, `@Validation`, and the HTTP
method decorators under `packages/common/src/` only write `reflect-metadata`
entries under `Symbol.for("aponia.*.metadata")` keys. They build no graph, no
routes, and no container. `@Injectable()` is intentionally a no-op that exists
so `emitDecoratorMetadata` records `design:paramtypes`.

`compileRootModule` in
`packages/platform-elysia/src/modules/module-compiler.ts` reads
that metadata and lowers decorated classes into frozen `ModuleDefinition`,
`ControllerDefinition`, and `Provider` descriptors. `@aponiajs/core` only ever
sees descriptors — it never imports `reflect-metadata` or decorator logic.
Applications can hand-write descriptors instead (`defineModule`,
`defineController`, `defineControllerRoutes`,
`defineWebSocketGateway`, `provideValue`/`provideFactory`/`provideClass`/
`provideAlias`) and skip decorators entirely. Both paths must stay supported.

### Dependency direction

`common` ← `core` ← `platform-elysia` / `platform-hono` / `platform-h3`,
one-way; `lifetimes` also depends only on `common`, and `core` depends on
`common` and `lifetimes`. The build-time `compiler` package has no runtime
dependency. Never add Elysia, HTTP, or Bun runtime APIs to
`common`. Never import another package's private source path; cross-package
imports use the package name, resolved through workspace links (Bun) and the
aliases in the root `vite.config.ts` (Vite+). Each platform is standalone and
never imports another platform.

### Module graph and visibility

`compileModuleGraph` (`packages/core/src/scanner/graph-compiler.ts`) walks imports depth-first,
identifies modules by `instanceId ?? id`, and validates eagerly at compile time,
before any instance exists: duplicate module identity, import cycles, duplicate
tokens inside a module, exports of tokens the module cannot resolve, unresolvable
provider dependencies, and unresolvable controller dependencies.

`ModuleGraph.locate` resolves a token against the module's own providers first,
then against imports that **export** that token, then against predefined providers
as a final fallback. A provider that is not exported
is invisible to importers. Two imports that resolve the token to different
modules raise `AMBIGUOUS_PROVIDER` rather than picking a winner; two that
re-export one shared provider agree on it, which is what makes a diamond legal.
Resolutions are memoized per module.

`AponiaContainer` (`packages/core/src/injector/container.ts`) caches one instance per
provider per module for a singleton, forks one per request for `Scope.REQUEST`,
and constructs a fresh instance per injection for `Scope.TRANSIENT`; it detects
provider dependency cycles during resolution. `get()` deliberately enforces
root-module visibility; `resolveModuleProvider()` is the internal platform SPI
that resolves inside an arbitrary module and is not application API.

### Configurable module registrations

`ConfigurableModuleBuilder` (`packages/common/src/module-utils/configurable-module.builder.ts`)
generates the `register`/`registerAsync` pair — or the pair under the names
`setClassMethodName` states — plus `MODULE_OPTIONS_TOKEN`, `OPTIONS_TYPE`, and
`ASYNC_OPTIONS_TYPE`. It mirrors Nest's builder: every setter returns a copy,
`setExtras` transforms the generated definition, `alwaysTransient` adds
`CONFIGURABLE_MODULE_ID`, and an asynchronous registration accepts `useFactory`,
`useClass`, or `useExisting`, with `provideInjectionTokensFrom` filtering a
parent module's providers. `forFeature` builds one named feature registration.

`moduleOptionsProviders` (`packages/common/src/module-utils/module-async-options.ts`)
is the one lowering every asynchronous registration uses. It awaits a factory's
Promise and a factory method's Promise before `transform` runs, so validation
applies to the resolved value exactly as it applies to `forRoot`'s literal.
`useClass` reads the factory class's constructor dependencies from
`design:paramtypes`; `useExisting` aliases the existing provider instead of
registering a second instance. `normalizeProvider` lowers a Nest-shaped
`{ provide, useValue | useFactory | useClass | useExisting, inject? }` literal,
and lowering a decorated `useClass` without `inject` infers its constructor
dependencies. Never reintroduce a package-local copy of this wiring.

### Bootstrap order

`AponiaFactory.create`
(`packages/platform-elysia/src/application/aponia.factory.ts`):

1. create the system logger (`false` disables, an array sets log levels, a
   `LoggerService` replaces it);
2. `compileRootModule` then `createContainer`;
3. create the root `Elysia` named after the root module id with the requested
   `elysia.precompile` policy, optionally passed through
   `configureNative`, which must return the same instance it receives;
4. first pass over `container.graph.modules`: `initializeModule` eagerly
   instantiates providers, and `PluginModule` modules mount their native
   plugin;
5. second pass: instantiate each controller; decorated controllers register
   their compiled routes directly on the root application, while low-level
   descriptors fall back to `buildPlugin`, real-`Elysia` validation, and
   `use()`; log `RoutesResolver`/`RouterExplorer` lines for both paths; then
   run `onModuleInit` over every hooked provider and controller, modules in
   graph order, which is the moment between the controller pass and the gateway
   pass;
6. await `nativeApplication.modules` so promised, asynchronous, and
   controller-owned native plugins finish contributing routes before WebSocket
   collision checks;
7. compile one gateway plan per class provider — the one it declares, or the one
   read off `@WebSocketGateway()`/`@SubscribeMessage()` on `useClass` — reject
   duplicate paths and message events, resolve the existing singleton provider
   instance, register one native `application.ws()` route, inject
   `@WebSocketServer()` properties, and run `afterInit`;
8. await `nativeApplication.modules` again for any gateway initialization work,
   run the one `onApplicationBootstrap` pass over the graph — after every route
   and gateway is mounted and before anything can listen — and wrap everything
   in `AponiaApplication`.

`compileDecoratedController` delegates route lowering to
`routing/route-compiler.ts`.
That file joins paths, freezes the route plan, converts each declared
`RouteSchema` into an Elysia hook, generates a fixed invoker, and registers
`application.route(method, path, handler, hook)`. Handlers receive the Elysia
context, which `@aponiajs/common` describes platform-neutrally as
`RouteContext`.

### Route validation

Route decorators accept an optional schema (`@Post("/", { body })` or
`@Post({ body })`). Each slot accepts either a raw validator or one class
decorated with `@Validation(validator)`. Validation models are deliberately
one-schema-per-class: create, update, and path-parameter contracts are separate
classes rather than several schemas composed into one decorator. A same-named
interface derives the class instance fields from its validator, so controllers
name `CreateUser` directly without repeating `typeof`.

The files under `packages/common/src/routing/route-schema*` own the contract.
Validators are either Standard Schema implementations (`~standard`, so Zod,
ArkType, and Valibot) or platform-native JSON Schema validators matched
structurally through `ValidatorSchema`, the marker union every TypeBox 1 builder
declares on the type it constructs — `~kind` always, and `~refine`, `~codec`,
and `~unsafe` from the modifier wrappers — which is the union Elysia itself
accepts, so an Elysia `t` schema arrives unchanged and no package gains a
runtime TypeBox edge. TypeBox carries no phantom member describing the value a
schema produces, so `InferValidatorOutput` reads it through a type-only
`StaticDecode` import; `common` declares `typebox` as a compile-time-only
dependency for exactly that. The platform resolves
a validation-model token once while routes mount and passes its original
validator to Elysia unchanged; a declared route states that validator directly,
which is what takes the resolution off its startup path. Raw validators remain
the low-level escape hatch. Slots are `body`, `query`, `params`, `headers`,
`cookie`, and `response`;
`response` accepts either one validator or a status-specific validator map.
Keep `routeSchemaSlots`, `RouteContext`, model inference, and the platform hook
builder in sync when adding one.

Handlers receive their input through parameter decorators
(`packages/common/src/routing/route-parameters.ts`): `@Body`, `@Query`, `@Param`,
`@Headers`, `@Cookie`, `@State`, `@Req`, `@ResponseSettings`, `@HttpStatus`,
and `@Context`,
each optionally naming a single property. Metadata is stored per method under
`Symbol.for("aponia.route-parameters.metadata")`, and `routing/route-compiler.ts`
compiles the context-to-argument mapping once while mounting the controller. If
a handler has no parameter decorators, one declared parameter receives the whole
context, so `RouteContext` and the platform's `HandlerContext` stay useful
annotations. A zero-parameter handler skips unused context materialization.
TypeScript cannot contextually type a decorated method's parameters, which is
why types come from the handler's own annotations rather than from schema
inference — do not reintroduce an inference-based route API to work around it.

### WebSocket gateways

Gateway decorators live in
`packages/common/src/websockets/websocket.gateway.ts` and remain
platform-neutral. A gateway is a class provider in `@Module({ providers })`:
bootstrap compiles the plan the provider declares, or the metadata on
`provider.useClass` when it declares none, and resolves the existing container
instance through its provider token either way. Never construct a second
gateway instance or add a separate gateway container.
`defineWebSocketGateway` in
`packages/platform-elysia/src/websockets/gateway-definition.ts` is the declared
half of that pair, and a plan states only what the decorators record — path,
payload limit, handshake guards, origin allowlist, idle timeout, ping policy,
handlers, and server properties — because lifecycle is resolved from the
instance.

`@WebSocketGateway()` defaults to `/ws` and accepts a path string or an options
object with `path`, `maxPayloadLength`, `guards`, `origins`, `idleTimeoutMs`, and
`sendPings`.
`@SubscribeMessage(event)` records named handlers;
`@MessageBody()`/`@MessageBody("property")` and `@ConnectedSocket()` describe
their arguments; `@WebSocketServer()` receives the root Elysia application.
`OnGatewayInit`, `OnGatewayConnection`, and `OnGatewayDisconnect` use
`afterInit`, `handleConnection`, and `handleDisconnect`.

Native WebSocket has no named-message protocol, so the Elysia adapter owns one
documented JSON envelope: incoming messages are `{ event, data }`. Ordinary
handler results are emitted under the subscribed event, `WsResponse` selects a
different event, and `undefined` sends nothing. Preserve `null`, `false`, and
`0`. Promise, generator, and async-generator results are supported without
adding RxJS. Socket.IO namespaces, rooms managed by an adapter, and
acknowledgement callbacks are not emulated.

`packages/platform-elysia/src/websockets/websocket.gateway.ts` compiles message
argument binding once, rejects duplicate canonical paths/events before
listening, and delegates the upgrade, serialization, native socket,
publish/subscribe, and backpressure primitives to Elysia. Client-visible errors
use `{ event: "exception", data: { code, message } }` and never expose a stack
or cause. Keep `WebSocketClient` and `WebSocketServerRef` as transparent type
aliases over the native Elysia objects.

### Native plugin context types

Compiling a decorated controller erases the plugin instances a module imports, so
nothing statically links `PluginModule.register(plugin)` to a handler.
`HandlerContext<TSchemaOrPlugins, TPlugins>` in
`packages/platform-elysia/src/interfaces/route-context.interface.ts` closes that gap
explicitly: it
accepts one Elysia instance type or a tuple of them and builds the `Singleton`
that `Context` needs. The first argument holds either a route schema or the
plugins — an all-optional `InputSchema` also matches an Elysia instance, so the
conditional tests for the plugin shape first and only then treats the argument as
a schema. Applications shorten the annotation with their own
`AppContext<TSchema extends RouteInputSchema = {}>` alias rather than a
framework-level registry; ambient plugin registration through declaration
merging was rejected because it leaks across a whole compilation.
For model-backed route schemas, the platform lowers validation classes through
a type-only Standard Schema projection before handing the schema to Elysia's
`Context` types. Keep that projection aligned with bootstrap-time runtime
lowering, including response maps; it must never read metadata or construct a
runtime validator.

`definePlugin` in `plugins/plugin-module.ts` is
`PluginModule.register` plus
the plugin it installs, exposed as a real `plugin` property rather than a phantom
type, so `PluginSource` accepts both an Elysia instance and that import.
Exporting the result as a value beside a same-named type is what lets an
annotation drop `typeof`; TypeScript has no other way to name a value in a type
position. The merge mirrors Elysia's own `.use()` signature —
`~Singleton` for `decorator`, `store`, `derive`, and `resolve`, plus `~Ephemeral`
derives and resolves, which are the `scoped` ones. `~Volatile` is excluded because
a plugin-local derive never reaches a controller mounted beside the plugin.
Keep the type and that runtime behavior in step; `src/plugins/plugin-context.spec.ts`
asserts both, and its compile-time assertions fail `bun run check` when the
mapping widens or drops a plugin type.

Elysia compiles handlers by statically reading their source (sucrose), so
generated route invokers must expose every context field they use directly and
call the controller with `handler.call(instance, ...)`. Binding is compiled and
cached during bootstrap. Synchronous handlers must stay off Elysia's async
composition path, and any handler whose function kind and emitted
`design:returntype` cannot prove a synchronous return stays Promise-capable;
the handler's own source is never consulted. Never forward every request
through a generic context mapper. Hiding context
behind `Reflect.apply`, or passing the whole context to a generic helper,
respectively drops required fields or makes Elysia materialize every optional
field. Both break the route contract or its hot path.

### Errors

Failures throw `AponiaError` with a code from the closed `AponiaErrorCode` union
in `packages/common/src/exceptions/aponia-error.interface.ts` (`MODULE_CYCLE`, `DUPLICATE_MODULE`,
`DUPLICATE_PROVIDER`, `INVALID_EXPORT`, `AMBIGUOUS_PROVIDER`, `MISSING_PROVIDER`,
`PROVIDER_CYCLE`, `INVALID_PROVIDER`, `UNRESOLVED_CONSTRUCTOR_DEPENDENCIES`,
`INVALID_CONFIGURATION`, `INVALID_CONFIGURATION_VALUE`,
`INVALID_CONTROLLER`, `INVALID_MODULE`,
`INVALID_NATIVE_APPLICATION`, `UNSUPPORTED_ELYSIA_VERSION`, `APPLICATION_NOT_LISTENING`,
`UNSUPPORTED_ARGUMENT_HOST`, `UNSUPPORTED_CONTROLLER`, `DUPLICATE_ROUTE`,
`INVALID_VALIDATION_MODEL`,
`INVALID_WEBSOCKET_GATEWAY`, `DUPLICATE_WEBSOCKET_GATEWAY`,
`DUPLICATE_WEBSOCKET_HANDLER`, `INVALID_WEBSOCKET_MESSAGE`,
`UNKNOWN_WEBSOCKET_EVENT`, `WEBSOCKET_HANDLER_ERROR`, `UNSAFE_CODE_GENERATION`,
`UNGUARDED_AUTHORIZATION`) plus frozen structured
`details`. Tests assert on those codes; extend the union instead of throwing a
bare `Error`. Argument and generator input mistakes in the CLI use plain
`Error`/`TypeError`; a decorator factory called with an argument it cannot accept
throws `TypeError` while the declaration is made, before any descriptor exists.

Application-owned HTTP failures use `HttpError` from
`@aponiajs/platform-elysia`. `httpErrors` covers every 4xx and 5xx status in
Elysia's supported `StatusMap`; responses use RFC 9457
`application/problem+json` and never serialize the stack or cause. These are
deliberate application failures. Anything else a handler throws becomes a `500`
Problem Details response, reported through the system logger, unless a declared
exception filter answers it first or Elysia's own error path already answers it:
every route the platform mounts compiles a default Problem Details mapping last
in its own `error` array, behind the filters it declares, and that mapping
declines an exception carrying its own `status` or `toResponse()` and every
status Elysia already decided, so validation `422`s, parse `400`s, a failed
transform decode, `status()`, and `HttpError` keep the responses Elysia gives
them.

### CLI

Independent of the runtime packages and driven by libraries rather than
hand-rolled parsing, with one narrow exception: the CLI imports the
diagnostic formatter from `@aponiajs/common`, the one formatter every surface
renders through (see `packages/cli/AGENTS.md`). `commands/arguments.ts` parses with `yargs-parser`;
`generation/component-names.ts` derives names with `change-case` and
`inflection`; `generation/project-generator.ts` renders
`templates/application`; `generation/schematic-generator.ts` orchestrates
configuration, planning, rendering, module registration, and writes through
focused collaborators in the same directory.
`generation/module-registration.ts` rewrites `@Module()` metadata with
`ts-morph`. A REST CRUD resource also emits `<name>.model.ts`; that file owns
separate `@Validation()` classes for create input, partial update input, and
shared path parameters. Controllers and services use those classes directly,
while non-REST transports retain ordinary DTO files. Gateway schematics emit
`@WebSocketGateway()` providers; WebSocket CRUD resources generate stable
create/find-all/find-one/update/remove message handlers. `runCli` prints
`CREATE`/`UPDATE` change lines and returns an exit code — it never throws.
`aponia g library <name> --publish` emits a publishable package with exports,
both test lanes, `aponia.library.json`, `llms.txt`, `AGENTS.md`, and a Vite+
build; `aponia library check` validates that surface read-only.
`aponia manifest` prints the guarded framework contract (decorators, metadata
keys, error codes, route slots, schematics, lifecycle, packages, and version).
`aponia agent init` installs client guidance from one source.
`aponia library search` reads the curated library catalog, which
`scripts/library-catalog.spec.ts` keeps aligned with published packages.

### Current scope

Implemented: decorated modules and HTTP controllers, hand-written descriptors,
Standard Schema and native validator route validation, one-schema validation
models, request parameter decorators, singleton/request/transient DI, optional
injection (`@Optional()`), `ModuleRef`, class/value/factory/alias providers,
explicit tokens, validated configuration, module imports and exports, global
modules, `forwardRef()`, provider and application lifecycle hooks, standalone
application contexts (`AponiaFactory.createApplicationContext`), structured
logging, generators, native Elysia escape hatches, application-owned native
plugins mounted through `AponiaApplicationOptions.plugins`, concise inferred
controller registration, RFC 9457 application errors, provider-registered
WebSocket gateways, middleware, guards, interceptors, exception filters,
parameter and route pipes, response serialization (`@Serialize()`), request
context, API versioning (`@Version()` with URI, header, and media-type
negotiation), route deprecation headers
(`@Deprecated()`), Server-Sent Events (`@Sse()`),
opt-in strict code generation (`strictCodegen`, on every platform, with the
explicit `allowDecoratedFallback` opt-in for the decorated lowering), bearer
JWT authentication with
OIDC discovery, refresh-token rotation, and access-token revocation
(`@aponiajs/auth`), health probes, lazy
module loading (`LazyModuleLoader`),
graceful shutdown,
and the opt-in packages `@aponiajs/openapi`, `@aponiajs/cors`, `@aponiajs/cron`,
`@aponiajs/schematics` (the Nest-shaped schematic collection `aponia-cli.json`
names),
`@aponiajs/graphql`, `@aponiajs/testing`,
`@aponiajs/devtools`, `@aponiajs/cache`, `@aponiajs/events`, `@aponiajs/http`,
`@aponiajs/rate-limit`, `@aponiajs/security`, `@aponiajs/session`,
`@aponiajs/compression`, `@aponiajs/queue` (in-process jobs and a bundled
SQLite outbox),
`@aponiajs/database` (Drizzle transactions, repositories, and SQL migrations),
`@aponiajs/lifetimes` (scoped lifetimes, borrow views, typestate, and linear
consumption), `@aponiajs/compiler` (the build-time compiler), and message-pattern microservices (`@aponiajs/microservices`: the transport
contract, CBOR request/reply envelopes, a client and server runtime, an
in-memory reference transport, adapter factories for NATS, MQTT, RabbitMQ,
Kafka, Redis Streams, SQS, Pub/Sub, and Service Bus, and `@MessagePattern()` /
`@EventPattern()` handlers dispatched by the boot), `@aponiajs/mcp` (a Model Context Protocol endpoint mounted
from the official SDK), delivery adapters (`@aponiajs/nitro`, `@aponiajs/cloudflare`: Workers fetch delivery with Durable Object gateways), first-class H3, Hono, Node, and Deno platforms (`@aponiajs/platform-h3`,
`@aponiajs/platform-hono`, `@aponiajs/platform-node`, `@aponiajs/platform-deno`), and serverless adapters
(`@aponiajs/serverless`: Web Fetch, AWS Lambda, Azure Functions, Google Cloud Functions, and Vercel/Netlify Edge), a standalone `ws` WebSocket transport
(`NodeWebSocketRuntime` in `@aponiajs/platform-node`), a shared Nest application
surface on Elysia, Hono, H3, Node, and Deno (`useGlobalGuards`, `useGlobalInterceptors`,
`useGlobalPipes`, `useGlobalFilters`, `enableCors`, `useSecurityHeaders`,
`setGlobalPrefix`, `enableVersioning`, `enableShutdownHooks`, `useLogger`,
`flushLogs`, `getHttpServer`, and `init`), Blade views
(`@aponiajs/view`: layouts, sections, components, slots, and props), and the
typed client (`@aponiajs/client`: an Eden-style client from the route map
`aponia build` writes, identical on Elysia, Hono, and H3 with Node/Deno parity unverified, with a freshness
check at boot that refuses a stale map).
Not implemented: managed broker provisioning, an outbox relay that carries the
bundled SQLite outbox into a broker, and MVC adapters for Express or Fastify.
Treat this list as the scope of record for the current release.

Platform parity is explicit rather than blanket. A feature package contributes
only neutral artifacts — providers, controllers, an `HttpPolicy`, a
`RequestLifecycleHook`, and teardown — and states the capabilities it needs with
`requirePlatformCapabilities`. No plugin source names a platform, ships a
per-runtime `adapters/` directory, or states a `platforms` allowlist; a boot
refuses a missing request-path capability with `UNSUPPORTED_PLATFORM_FEATURE`,
naming the package, the capability, and the platform. `backgroundWork` is a
deployment note rather than a refusal. Each platform package is standalone
over the shared contracts in `@aponiajs/common` and `@aponiajs/core`. See
`docs/platforms/platform-parity.md`.

## Coding Style & Naming Conventions

Write strict TypeScript using ESM, two-space indentation, and explicit `.ts`
extensions for local imports. Oxfmt and Oxlint, invoked by `bun run check`,
define the canonical formatting and lint rules. Use PascalCase for classes and
modules, camelCase for functions and variables, and the Nest kind suffixes the
layout section lists. Controllers delegate business behavior to injectable
services. A file is never renamed into a kind it does not implement, and a
descriptive name is kept where Nest's own core keeps one (`scanner.ts`,
`graph-compiler.ts`, `injector.ts`).

Framework-internal conventions that reviewers enforce:

- Return frozen data from public APIs; descriptors and metadata are immutable.
- Use `#private` class fields for internal state, not `private`.
- Keep type-only imports under `import type` (`verbatimModuleSyntax` is on).
- Prefer `const` type parameters for literal inference in public helpers.
- Mark internal-but-exported platform APIs with `@internal`.

All repository content, including comments and documentation, must be English.
Before finishing file changes, scan for Thai characters with
`rg -nP '[\x{0E00}-\x{0E7F}]' --glob '!node_modules/**' --glob '!dist/**' .`.

### Reuse Before Build

Search for a maintained library before implementing general-purpose behavior.
Use existing packages for concerns such as CLI parsing, AST manipulation,
validation, globbing, case conversion, inflection, and SemVer. Prefer packages
with active maintenance, TypeScript declarations, a compatible license, and
verified Bun support. Do not duplicate a library's behavior with handwritten
utilities. Write custom code only for Aponia-specific domain behavior when no
suitable maintained package exists, and document that decision in the pull
request or an architecture decision record.

Standards beat bespoke contracts: when an ecosystem specification already exists
for a boundary, adopt it instead of inventing an Aponia-only shape.

### Clean Code

- Keep modules and functions focused on one responsibility.
- Use descriptive names and explicit types; do not use `any`.
- Prefer small pure functions, immutable data, and early returns.
- Apply KISS, DRY, and YAGNI; avoid speculative abstractions and duplicated logic.
- Keep framework-specific templates separate from parsing, naming, filesystem,
  and source-transformation concerns.
- Make dependency boundaries explicit and wrap third-party APIs only where the
  wrapper expresses Aponia domain behavior.
- Add focused tests for success, failure, and edge cases whenever behavior changes.

## Testing Guidelines

Add tests for every behavioral change. Bun owns the primary suite; Vite+ tests
protect toolchain compatibility. The aggregate coverage gate requires at least
98% aggregate line coverage, 95% functions, and a 95% per-package line floor, and fails when an executable runtime source is
missing from LCOV. Prioritize module boundaries, dependency resolution, route
mapping, CLI output, and failure cases. Run `bun run check`,
`bun run test:coverage`, and `bun run test:vite-plus` before submitting. Follow
[`RULES.md`](./RULES.md) for change-level coverage and additional lane requirements.

The two lanes are mirrored, not shared. Bun runs `packages/*/src/**/*.spec.ts`
against workspace links; Vite+ runs `packages/*/test/*.conformance.ts`, whose
include glob and `@aponiajs/*` source aliases live in the root `vite.config.ts`.
New framework behavior normally needs a case in both.
`packages/cli/test/generated-application.e2e-spec.ts` packs the CLI and boots the
generated application, so it is slow and excluded from the default lanes.

Every package `tsconfig.json` extends the shared `tsconfig.base.json`, which
declares `experimentalDecorators` and `emitDecoratorMetadata`, and
`scripts/toolchain-config.spec.ts` holds the effective values. Bun
selects its transpiler configuration from the **process working directory**, so a
package that omits them does not fail loudly when a command runs from its own
directory: decorators transpile with stage-3 semantics, `design:paramtypes` is
never emitted, a decorated controller gets an empty route plan, and the
application answers `404` without throwing. That is why `bun run --filter
@aponiajs/cli test` once failed while the same tests passed from the repository
root, and it is a live hazard for an application started from a directory whose
own `tsconfig.json` lacks the options — check the consumer's configuration before
suspecting the framework. A package build config (`tsconfig.build.json`) also
extends the base but clears `paths`, so the declaration emitter does not follow
workspace mappings into other packages' sources.

Prefer exercising public entrypoints: build an application with
`AponiaFactory.create` and assert through `application.handle(new Request(...))`,
and assert `AponiaError.code` rather than message text. `scripts/*.spec.ts` are
guard tests over documentation wording and version
synchronization — a documentation edit can fail the suite.

## Commit & Pull Request Guidelines

Persistent release branches follow npm's primary distribution channels:

| Branch       | Required version                  | Primary dist-tag |
| ------------ | --------------------------------- | ---------------- |
| `tanya`      | `X.Y.Z-alpha.N` or `X.Y.Z-beta.N` | `alpha` / `beta` |
| `release/rc` | `X.Y.Z-rc.N`                      | `rc`             |
| `main`       | stable `X.Y.Z`                    | `latest`         |

`tanya` is the default branch and the alpha/beta development line; `main` is
the stable release branch.

`next` is an npm alias over the newest alpha, beta, or rc and never owns a
branch. Canary versions are stamped and published by CI without being committed,
so there is no canary branch either.

Create every feature or fix on a dedicated branch from the release branch it is
intended for, named `feature/<short-kebab-description>` or
`fix/<short-kebab-description>`. `tanya` is the default base and pull-request
target for routine work. Do not add work directly to a release branch, a
documentation branch, or an unrelated feature branch.

After every successful push, ensure that an open pull request targets the same
release branch the work started from. Create the pull request immediately when
none exists; otherwise confirm that the existing pull request includes the
pushed commit. The pull request title must follow Conventional Commits, and its
description must summarize the intent, affected areas, and validation results.

Promote a release forward only: `tanya` (alpha, then beta) → `release/rc` →
`main`. Create a dedicated promotion branch from the source channel, run the
matching `version:beta`, `version:rc`, or `version:patch` command, and open a
pull request into the next channel. Never merge a less mature channel directly
into a more mature branch without the matching version transition.

Use concise Conventional Commit subjects, for example
`feat(cli): align starter layout with Nest`.

Routine work targets `tanya` and bumps with the command matching its channel:
`version:alpha` on the alpha line, `version:beta` once the line moves to beta.
Use `version:rc` only on matching promotion work. Never promote a bare `X.Y.Z`
into `main`, which npm would serve as `latest`, without explicit sign-off.

Every push must raise the synchronized workspace version. The root manifest and
all publishable packages share one version; run the smallest valid
`bun run version:*` command and commit its output with the change. CI's `verify`
job fails when the version is unchanged, lower, invalid, or inconsistent across
manifests or `bun.lock`. Run `bun run release:dry-run` when package contents
change. See `docs/operations/releasing.md`.

The npm distribution tag is derived from the version by
`scripts/distribution-tag.ts`, never chosen by hand: stable → `latest`,
`-alpha.N` → `alpha`, `-beta.N` → `beta`, `-rc.N` → `rc`, `-canary.*` → `canary`,
with `next` applied only as an alias over the newest `alpha`, `beta`, or `rc`.
Any other prerelease identifier fails the release gate. Use `version:alpha`,
`version:beta`, `version:rc`, and `version:patch` to move between channels, and
`release:tag` to print the resolved channel.

Public behavior changes belong in `docs/` and the affected package README as part
of the same pull request. Pull requests should explain intent, list affected
packages, link relevant issues, and include validation results. Add terminal
output or screenshots only when they clarify CLI, logging, or visible behavior.
Never commit secrets, generated archives, `node_modules/`, or local environment
files.
