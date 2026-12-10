# @aponiajs/platform-elysia — Agent Guide

Read the [repository guide](../../AGENTS.md) first. This file covers only what is
specific to this package.

## What this package owns

The Elysia adapter: it lowers decorated classes into descriptors, bootstraps the
application, maps HTTP routes and WebSocket gateways, and mounts native plugins.
It depends on `common` and `core`, with `elysia` as a peer.

| Domain             | Owns                                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `adapters/`        | The native Elysia adapter the shared factory boots                                                                                      |
| `application/`     | Factory orchestration, application lifecycle wrapper, readiness and liveness probes, the stop-signal installer, public option contracts |
| `compiler/`        | In-memory JIT compilation, Bun preload hook, and descriptor caching                                                                     |
| `configuration/`   | The boot-time loader that validates a declared configuration                                                                            |
| `modules/`         | `compileRootModule` and decorator-to-descriptor lowering                                                                                |
| `controllers/`     | Controller descriptors, direct registration, enhancer resolution, `CONTROLLER_KIND`                                                     |
| `exceptions/`      | Typed HTTP errors, RFC 9457 Problem Details responses, and the default mapping                                                          |
| `inspection/`      | Read-only projection of a compiled application for build-time consumers                                                                 |
| `interfaces/`      | The type-only contracts for the application, context, gateway, and route surface                                                        |
| `plugins/`         | Native plugin module registration and plugin contracts                                                                                  |
| `routing/`         | Route plans, compiled invokers, schemas, native context types, downloads, and the static-asset hook                                     |
| `websockets/`      | Provider discovery, gateway plans, message dispatch, and native socket types                                                            |
| `middleware/`      | Middleware mounting over the shared `runMiddlewareChain`                                                                                |
| `microservices/`   | The Elysia microservice runtime binding                                                                                                 |
| `request-context/` | The Elysia request-context binding                                                                                                      |
| `version.ts`       | The package's own version, read from its manifest, which generated artifacts are checked against                                        |

`src/index.ts` is the only public barrel. Type-only contracts live in
`interfaces/<name>.interface.ts`; a runtime module stays beside the domain that
owns it.

## Invariants

- Bootstrap order is load-bearing: logger, compile and create the container,
  create the root Elysia named after the root module id with its explicit
  compilation policy, mount the application's own `plugins` entries, first pass
  mounting plugin modules and eagerly
  instantiating providers, controller mounting, the `onModuleInit` pass over the
  graph in module order, await native plugin composition,
  WebSocket gateway registration and initialization, then await
  `nativeApplication.modules` again and run the one `onApplicationBootstrap`
  pass before the wrapper is returned.
  `configureNative` must return the instance it receives. The application's own
  enhancer declarations resolve between the first pass and the controller loop.
  The internal `AponiaFactory.prepareApplication` seam gives a caller one compiled
  container before the HTTP mount. It mounts eagerly by default and lets a caller
  defer mounting until `init()`, `handle()`, or `listen()` to configure the surface
  first. The native host is bound to that mount and both handles share shutdown.
- `AponiaFactory.createApplicationContext` boots the provider graph without a
  listener or controller mount. It runs provider lifecycle hooks and owns the
  same shutdown order; `collectLifecycleCalls(..., false)` is the provider-only
  pass. A worker context must not instantiate controllers.
- A route's `@Serialize()` is applied in the compiled `afterHandle`, after the
  interceptor `after` halves and before Elysia sends the response. A serializer
  is a claim about the response, so a route carrying one mounts an `afterHandle`
  even when it has no interceptors.
- A route's `@Version()` is part of its compiled path: `@Version("1")` mounts
  under `/v1`, and a handler declaration overrides the controller's. Route
  uniqueness sees the versioned path.
- `versioning.type` selects negotiation at the fetch boundary, not a second
  mount. `header` and `media-type` compile one table from the booted routes
  (literal paths, `:param`, `:param?`, and `*`) and rewrite a request to the
  version's `/vN` prefix before Elysia routes it, so the selected route's
  hooks and validation run unchanged. A version no handler declared answers
  `400` with `API_VERSION_NOT_FOUND`; an unversioned route is never rewritten.
  The table is derived from `controller.compiledRoutes`, so inspection and
  OpenAPI still name one `/vN` path per version.
- A route's `@Sse()` mounts a `beforeHandle` that sets `text/event-stream`,
  `cache-control: no-cache`, and `connection: keep-alive`, even when the route
  has no guard or interceptor. The `sse()` helper marks each yielded payload.
- `strictCodegen: true` refuses a compiled route without a generated invoker
  with `UNSAFE_CODE_GENERATION`. The framework default stays `false` for
  descriptor-less applications; an application opts in explicitly.
  `allowDecoratedFallback: true` beside it falls back to the decorated
  lowering for such a route instead of failing, and the boot logs one line
  naming the route — the fallback is never silent.
- `LazyModuleLoader` compiles a module graph after boot, runs provider-only
  lifecycle hooks, and returns a `LazyModuleRef` with `get` and idempotent
  `close`. It does not mount controllers or inherit the parent's private
  providers.
- `AponiaApplicationOptions.plugins` mounts native plugins on the root
  application from the options, beside the module-graph pass and before it, and
  it is a whole-plugin mount rather than an alternative module registration. An
  entry is the plugin value itself — nothing resolves from the container on this
  path, so no entry can fail a boot — and an entry that is `undefined` mounts
  nothing, which is the shape a plugin factory states a decision with. The
  element type is `ElysiaPlugin | undefined` from `plugins/plugin.types.ts`
  so an entry is exactly what `.use()` accepts. Both hook phases run in mount
  order, so a hook declared here runs before one a module's plugin declares;
  `src/application-plugins.spec.ts` pins that order and the option's three
  shapes. The option exists for the plugins no module can declare — an `imports`
  entry is lowered only when it is a single identifier naming a declaration read
  from the project's own source, so a registration's `DynamicModule` declines the
  module that wrote it in every spelling, and a declined root leaves the artifact
  the build writes holding no declaration for it — written without the module, or
  replaced with an empty record when that root was the only module a build could
  lower — so the boot lowers the decorated root and the registration still mounts.
  It is deliberately not an `imports` option on the
  factory, because an option is not in the descriptor and the declared graph
  would miss it for the same reason. Nothing about an entry reaches
  `compileRootModule` or a generated artifact. The boot registers one inert
  module per defined entry in the graph it compiles — `application/factory-plugins.ts`
  owns that shape, carrying only the plugin's name and the framework version, with
  no providers, controllers, or imports — so inspection and Devtools `/graph` name
  what the option mounted, and the boot-time manifest check reads it, but the
  inert module mounts nothing itself and runs no lifecycle hook, so the option is
  never a substitute for a module registration a module could have made. A
  prepared application compiles its container before the option is known, so its
  graph carries no inert module.
- **No second route table, container, or guard pipeline** — except `fastDispatch`
  (`default: true`): eligible static routes dispatch through `@aponiajs/core`'s
  `compileStaticDispatchTable` in `AponiaApplication.handle` when no native plugins,
  middleware, HTTP policies, request hooks, versioning, request context, static
  assets, callback controllers, WebSocket gateways, or `configureNative` are active
  (`fastDispatch: false` opts out). The root `Elysia` instance also defaults
  `abortSignal` to `false` unless overridden in `options.elysia`.
- The `ALL` method mounts through Elysia's `all()`, not `route("ALL", ...)`:
  Elysia's type accepts the string but its router answers `404` for it.
  `routing/native-route.ts` owns that mapping, and `route-uniqueness.ts`
  refuses an `@All()` path that a single-method route also claims.
- `@Header()` and `@HttpCode()` compile into the route's `beforeHandle`, ahead
  of the guards, so a permission refusal carries the declared headers and the
  declared status applies to a value the handler returns. A handler that
  returns a `Response`, throws `HttpError`, or sets its own status still wins.
- `@Ip()` reads the peer address from the platform context's server handle; the
  source-static invoker path names that expression directly, and a context with
  no server answers `undefined`.
- `AponiaApplicationOptions.prefix` is applied when a compiled plan mounts:
  `registerCompiledElysiaRoutes` joins it into the native path, header and
  media-type negotiation strips it before the version-table lookup and rewrites
  inside it, middleware matches the stripped path, and inspection projects the
  prefixed path. Health probes, native plugins, and a controller mounted through
  its own registration callback stay outside the prefix.
- Decorated controllers register their compiled route plans directly on the
  root Elysia instance. Low-level controller descriptors retain `buildPlugin`
  as their compatibility and escape-hatch path.
- Every dispatch that mounts a route states what it runs. A controller whose
  descriptor carries a compiled plan is mounted from that plan by bootstrap
  itself, with the enhancer resolution that plan's hooks are built from — both
  the application's own declaration and the resolution of the controller's own
  — so a plan is never mounted without them. A controller without a compiled
  plan mounts through the callback it was defined with, and that callback owns
  its routes' hooks: the platform never compiled them and has nothing to merge
  into. A plugin a definition's `buildPlugin` builds outside a boot resolves
  nothing, so `unmountedRouteEnhancers` is what it mounts with. A global
  enhancer is the application's declaration and resolves once, through the root
  module, so it reaches every route the platform mounts whatever module mounted
  it, and a class the root cannot reach fails the boot with `MISSING_PROVIDER`.
  `registerCompiledElysiaRoutes` takes that resolution as a required parameter
  for the same reason: a mount that merged nothing has to say so at the call
  site rather than omit it.
- A class registered on its own in `providers` is lowered from the metadata a
  decorator made TypeScript emit, so a class nothing decorates resolves to no
  dependencies however many parameters its constructor takes. That fails the boot
  with `UNRESOLVED_CONSTRUCTOR_DEPENDENCIES` instead of constructing the class
  with the missing arguments `undefined`, which nothing else would notice: the
  instance exists, its methods run, and the failure surfaces at the first use of a
  value nobody filled. `@Injectable()` on the class or `@Inject()` on each
  parameter is what makes the metadata exist, and `provideClass(provider, [])` is
  how an application states that the empty list is its decision — that form is
  trusted and not checked. The count compared is the constructor's own `length`,
  which keeps an optional parameter, because TypeScript erases `?` before run
  time, so a class with one of those and no decorator is refused too.
- A route's enhancers compile onto the route-local hooks their kind maps to:
  guards and an interceptor's `interceptBefore` join one `beforeHandle`, an
  interceptor's `interceptAfter` is an `afterHandle`, and a filter joins the
  route's `error` array the next bullet describes. The run order is the
  contract (`docs/build/enhancers.md` `## Run order`): guards, before halves, the
  handler, after halves reversed, filters most-specific-first, the default
  mapping last. Middleware and pipes run at their own documented positions —
  route middleware before the guards, pipes after the `interceptBefore` halves
  (`docs/build/enhancers.md` `## Run order`). Guards and before halves
  share one hook function so their order is the one the code states — the guards
  in declaration order, with the application's own declarations before the
  route's, then the before halves — rather than the order Elysia's own
  registration would produce. The after halves run over that whole list
  reversed, so the outermost interceptor's half runs last; each receives what
  the previous one returned, and `undefined` is the only answer that leaves the
  response unchanged, while `null`, `false`, and `0` are responses. An after
  half never runs when a guard or the handler threw, because Elysia never
  reaches the hook; the platform adds no check of its own for that. Every
  compiled hook is an asynchronous function, so a route carrying any enhancer
  half is Promise-capable whatever its handler is. A guard that refuses throws
  `httpErrors.forbidden(...)`, and that throw is the whole refusal: the throw
  reaches the route's own error path, where the `HttpError` is declined by the
  default mapping below and Elysia answers it through its own `toResponse()`. A
  route that declares no enhancer carries no `beforeHandle` and no `afterHandle`,
  and no `ExecutionContext` is built for one; the one hook it does carry is the
  default mapping. `interfaces/route-compiler.interface.ts` declares the route hook the
  platform mounts, so a lifecycle member is added there rather than by widening
  the native signature.
- A route's `ExecutionContext` is a per-request fork, never a shared mutable
  instance. The mount compiles one prototype per route for the immutable
  class/handler/route identity; each hook invocation calls `fork(context)` so a
  concurrent request cannot replace the context an async guard or interceptor is
  about to read. `src/controllers/enhancer-concurrency.spec.ts` pins the overlapping-request
  case; a route with no enhancer still allocates no context.
- Application-level pipes (`AponiaApplicationOptions.pipes`) resolve once
  through the root module and run before controller, method, and parameter
  pipes, for the same parameter kinds a route-level pipe covers. An
  application-level enhancer or pipe the root cannot reach fails the boot.
  `resolveApplicationPipe` is the strict resolution those two scopes use: a
  class goes through the container and propagates `MISSING_PROVIDER`, while
  `resolvePipe`'s empty-constructor fallback stays the route-level behavior and
  is never reached by a global pipe.
- `APP_GUARD`, `APP_INTERCEPTOR`, `APP_FILTER`, and `APP_PIPE` are collected by
  `@aponiajs/platform-core` from every module, in module order and declaration
  order within a module; an array expands where it was declared. A module may
  declare the same token more than once, and every registration runs. A class
  entry resolves in its declaring module; there is no `Reflect.construct`
  fallback, so a class no module provides fails the boot with
  `MISSING_PROVIDER`. A request-scoped `APP_GUARD` provider record is resolved
  in the current HTTP request rather than at boot. Reading an `APP_*` token
  through `application.get` or `ModuleRef.get` refuses with `MISSING_PROVIDER`
  and `pseudoProvider: true`.
- `AponiaApplication` carries the Nest surface: `useGlobalGuards`,
  `useGlobalInterceptors`, `useGlobalPipes`, `useGlobalFilters`, `enableCors`,
  `useSecurityHeaders`, `setGlobalPrefix`, `enableVersioning`,
  `enableShutdownHooks`, `useLogger`, `flushLogs`, `getHttpAdapter`,
  `getHttpServer`, `init`, and `close`. Because a boot mounts routes during
  `AponiaFactory.create`, a surface method records its configuration and
  `init()` re-runs the boot against the merged options once; a boot with no
  surface configuration is never re-run, and the factory options remain the
  descriptor path. `useSecurityHeaders` may be called only once. The merge is
  `@aponiajs/platform-core`'s `mergeApplicationSurfaceOptions`, the same one the
  shared Hono and H3 wrapper uses, so the three platforms cannot drift.
- `@Version()` and version negotiation add `VersioningType.CUSTOM`: the
  `versioning.extractor` reads the requested version from the request, and a
  custom registration without an extractor fails with
  `INVALID_CONFIGURATION_VALUE`.
- A request-scoped controller — declared with `@Injectable({ scope: Scope.REQUEST })`
  or bubbled there by a request-scoped dependency — is constructed once per
  request. Bootstrap does not construct it, mounts its compiled plan with the
  class prototype as the handler source, and passes an instance resolver the
  compiled handler calls with that request's instance, so a request cannot see
  another request's controller. Only a compiled plan can be mounted that way: a
  registration callback, a message pattern, and a generated invoker each close
  over one instance, so those are refused with `INVALID_CONTROLLER` and
  `UNSAFE_CODE_GENERATION` rather than silently bound to a prototype or a first
  request. Lifecycle collection skips request-scoped controllers and providers,
  which have no instance at boot. A gateway whose lifetime bubbles to request
  scope is bound once per socket: the first message or lifecycle call resolves
  its instance in a context carrying that socket, and `afterInit` is skipped
  because no socket exists at boot.
- An enhancer named by a decorator, a declared plan, or an option is resolved as
  a provider while its controller mounts — once per distinct class, never per
  route or per request — and a request-scoped enhancer is resolved inside the
  request it runs for, behind a forwarder built by the shared core resolver.
  The controller and its request-scoped enhancers share one scope, with or without
  `RequestContextModule`. A request-scoped interceptor can declare phases as
  methods or class fields. A class the graph cannot reach fails the mount with
  `MISSING_PROVIDER` before the route is registered.
- Every route the platform mounts from a compiled plan carries the default
  Problem Details mapping last in its own `error` array, behind the filters it
  declares, so the array reads `[...method, ...controller, ...global, default]`;
  the two mounts the bullet above leaves without a compiled plan carry no `error`
  array at all, and no enhancer hook either. Declared filters run
  most-specific-first — the reverse of the guard and `interceptBefore` order —
  and the first entry that returns anything other than `undefined` or `null`
  answers: those two are what Elysia's error path reads as no answer, so a filter
  returning `false`, `0`, or `""` answers with it rather than declining. A
  declared filter is consulted for every exception its `@Catch()` matches, an
  `HttpError`, a validation `422`, and a guard's refusal included; declining
  those is the mapping's own rule, not the array's. The
  mapping is built once from the
  boot's system logger and compiled into each route while it mounts, never
  registered on the root application: Elysia puts the application's handlers
  ahead of a mounted route's own, so a root hook would outrank every declared
  filter, and one registered after controllers mount reaches no route at all.
  It reports an unhandled failure through the logger under `ExceptionsHandler`
  and never lets the stack or the cause reach the response, and it declines
  whatever Elysia's own error path answers, by the same test Elysia applies: an
  `ElysiaCustomStatusResponse`, an exception carrying a numeric `status` or a
  `toResponse()`, and a context whose status was already decided — a number at
  or above `300` other than the generic `500`, or a status name. That keeps
  validation `422`s, parse `400`s, the `status()` escape hatch, `HttpError`
  (through its own `toResponse()`), and a failed `t.Transform` decode — which
  Elysia answers `422` and then rethrows the decode function's own plain `Error`
  for — exactly as Elysia answered them before the mapping existed. It also
  records the exception it mapped, keyed by the request the hook saw, in a
  `WeakMap` the boot owns and publishes on its diagnostics record: the `Response`
  the mapping returns is not on the after-response context, so that record is the
  only place a consumer reporting what a request received — the devtools
  `/requests` entry — can read it. Recording is the hook's whole second job and
  it returns the `Response` it always returned, because a hook in Elysia's error
  path that could change which handler answers would be a different answer rather
  than a report of one. The call goes through
  `errors/default-exception-filter.ts`'s `reportThroughLogger`, which guards it: a
  logger that throws as it reports a failure leaves both the record and the Problem
  Details answer intact, because the response depends on the hook returning and a
  logger an application supplies may throw. Such a logger is reported on `stderr` by a direct write —
  the only place this package writes a process stream — because the channel that
  would normally carry the diagnostic is the one that failed. Five call sites
  in this package report a failure and every one of them goes through that seam:
  this mapping,
  `createFilterHook`'s catch, which reports a filter that threw before declining
  to what answers next, `AponiaApplication.listen`'s catch, which reports
  the failure it is about to rethrow, `runShutdownHooks`'s catch in
  `application-bootstrap.ts`, which reports a hook that threw while the
  application was stopping and carries on, because `close()` may not become a
  call that cannot complete, and `installShutdownSignalHandlers`'s catch in
  `application/shutdown-signals.ts`, which reports a teardown that threw before
  the signal is re-raised, because a stop request has to end the process whether
  or not the teardown it ran succeeded. The rule is deliberately narrow —
  a call site that reports a failure guards, and a call site that reports
  progress does not, because a throw on a progress line aborts work that has not
  yet reported a failure and aborting it is louder than continuing. So no
  `logger.log(...)` line is guarded, and a logger that throws while the boot logs
  its routes fails the boot. `packages/devtools` has one report of its own that
  is a failure — the row it writes for a route analysis it could not read, which
  a throw would otherwise turn into a failed `/aot` request instead of the
  degraded half that endpoint promises — and it is guarded. The log line renders
  the failure as a rustc-style diagnostic through `@aponiajs/common`'s
  `formatErrorForLog`, while the record the mapping keeps states the same failure
  through `formatLogValue` — the exception's own account, name and message, never
  the stack — so the two surfaces disagree about form only, never about which
  failure they describe; both renderings are total, and a thrown value that
  refuses to be rendered is recorded as the literal `[unrenderable]` rather than
  allowed to throw inside the error path. A
  declared filter that throws is caught, logged the same way, and treated as
  declining, so the array continues to what answers next. The
  default hook is synchronous, so a route with no declared filter compiles the
  way it compiled before the mapping existed; a route with one carries an
  asynchronous hook per filter, because answering may await. A route-local
  `error` array runs under every compilation policy this release can select.
- `routing/native-route.ts` is the only module that calls Elysia's route
  registration API. A version that moves it fails there as
  `UNSUPPORTED_ELYSIA_VERSION` instead of as a bare `TypeError` from inside a
  compiled dependency. Do not call `.route()` anywhere else.
- `modules/route-uniqueness.ts` rejects a route two different declarations
  claim, raising `DUPLICATE_ROUTE` from `compileRootModule` with the method,
  path, both modules, both controllers, and both handler keys. Elysia would
  otherwise resolve a repeated `(method, path)` by whichever registration wins,
  so the answering handler would depend on mount order rather than being
  refused.
  The check reasons over the modules reachable from the compiled root by
  `imports` — the set `compileModuleGraph` mounts — because the module
  compiler's working maps also hold definitions the root never reaches. One
  `(controller, handler)` declaration reached through two of those modules, as
  a dynamic module merged onto a decorated class produces, repeats one route
  rather than claiming it twice, and stays supported. Routes a native plugin
  provides stay outside the check: plugins mount through `use()`, and a
  controller overriding one is Elysia's documented behavior. A low-level
  controller descriptor builds its routes in a callback that needs an instance,
  so it carries no route plan and, like inspection, contributes nothing to the
  check. `compileRootModule` is where the check lives so
  `inspectAponiaApplication`, which lowers through it, raises the same code for
  the same application. `collectClaimedElysiaRoutes` is that walk's read-only
  projection, kept for the one mount that happens outside the compiled graph:
  both functions iterate one shared `routeRegistrations` array rather than
  restating the walk, because a second walk is a second answer.
- `AponiaApplicationOptions.health` mounts readiness and liveness probes on the
  application's own route table, through `routing/native-route.ts` like every
  other route the platform registers, and `application/application-health.ts`
  owns the whole of it: which paths the option resolved to, the one-member
  `application/health+json` answer, and the readiness flag. The flag is the
  boot's own `ApplicationReadiness`, created in `application-bootstrap.ts` beside
  the shutdown plan rather than provided by the container, because what a probe
  answers is not an application's to set and a token would put a mutable
  lifecycle flag in reach of every route. The plan's first statement is
  `markShuttingDown()`, before `beforeShutdownDone` is even started, so readiness
  is `fail` from the moment the stop begins and every hook observes the same
  answer. Liveness reads nothing: it is `pass` for as long as the process answers
  at all, which is what keeps an orchestrator from restarting a draining replica.
  The probes carry no hook, deliberately, so no guard, interceptor, or filter
  reaches one — an orchestrator polling for readiness may not be able to present
  credentials. They mount outside the module graph, so nothing about them reaches
  `compileRootModule`, `inspectAponiaApplication`, or a generated artifact; the
  collision a controller would create is refused by `compileHealthProbes`
  instead, with `DUPLICATE_ROUTE` and the module and controller that claimed the
  path, because Elysia would otherwise answer the repeated `(method, path)` from
  whichever registration it resolves. `compileHealthProbes` also refuses a
  liveness and a readiness path that are the same path, with the same code and
  the narrower details `{ method, path }`: nothing claimed it, the two probes
  claimed it of each other. The response shape follows the IETF health-check
  draft, sends only the `status` member it requires, and never `warn` — so a
  field added here is a decision about that draft rather than a convenience.
- `AponiaListenOptions.shutdownSignals` is the only place the platform takes the
  process's stop signals, and it is asked for at the end of a successful
  `listen` rather than at boot. A boot that installed handlers would take the
  signals of every process that ever built an application object, which is the
  compatibility break the opt-in exists to avoid, and `src/graceful-shutdown.spec.ts`
  pins both halves: no listener appears without the option, and exactly one
  appears with it. `application/shutdown-signals.ts` owns the installation, and
  its two safety properties are the reason both loops are written the way they
  are: the listeners are removed synchronously as the first signal is answered,
  so a repeat reaches the runtime's default action, and the process is ended by
  re-raising the signal through `kill` rather than by an exit call, so the status
  stays the signal's own. `AponiaApplication` keeps one `#shutdownSignalsInstalled`
  flag, because `close()` followed by a second `listen` is a real path and a second
  installation would run the teardown twice and re-raise a signal the first set
  had already answered. Its target is a structural `ShutdownSignalTarget` that
  defaults to `process`, which is what lets a case observe the listeners and the
  re-raise without sending the test runner a signal; `src/graceful-shutdown.spec.ts`
  reads that seam, and `test/fixtures/shutdown-signal-app.ts` is where the real
  target is exercised, in a process whose own death is the assertion.
- Route parameter binding is compiled once while the controller is mounted.
  Generated invokers must expose each used context field directly and call the
  controller with `handler.call(instance, ...)`. A route keeps the synchronous
  invoker only when the handler's own function kind or its emitted
  `design:returntype` metadata proves a synchronous return; nothing else can
  prove one, so every other route is compiled Promise-capable, which costs at
  most one already-settled `await` per request. The handler source is never
  consulted: a Promise returned without a call expression
  (`return this.pendingLookup`) leaves no trace to match, and a synchronous
  invoker runs `onAfterHandle` before Elysia awaits that Promise, exposing the
  raw Promise to the lifecycle. Elysia compiles handlers by statically reading
  their source (sucrose): `Reflect.apply` hides required fields, while
  forwarding context through a generic mapper makes Elysia materialize every
  optional field on every request.
- `AponiaApplicationOptions.invokers` accepts the artifact `aponia build`
  writes. Its invokers are keyed by controller class token, and each factory
  builds a map keyed by handler property key once the container has created the
  controller instance. A controller without an entry, a property key missing
  from a supplied map, and a symbol-keyed handler all fall back to compiled
  binding, and an entry for a token no controller uses is ignored. The option is
  never mutated.
- `RouteHandler` declares its context parameter `never`, for the same
  reason `ControllerHandlerFactory` does with its instance parameter: an
  invoker is written against its own route's annotations
  (`@Body() body: CreateUser`), which `RouteContext` cannot describe, and a
  parameter that accepts nothing is the one type every such function is
  assignable to. A generated module therefore needs no cast for the artifact to
  be assignable to the option, and a hand-written invoker annotates the
  parameter itself when it reads the context. `registerCompiledElysiaRoutes` is
  the single place a supplied invoker is widened to the annotation the platform
  calls one with; the compiler's own handler needs no widening, and only the
  platform ever calls an invoker. Testing this contract is what
  `test/route-invokers.conformance.ts` is for: it pins the type, pins the
  generated shape's assignability, and boots the README's own map literal.
- `routing/invoker-artifact.ts` refuses an artifact whose `framework` is not
  `version.ts`'s own version, and one that carries no invoker map, before any
  controller mounts. A refusal is not an error: the fallback is the compilation
  the platform would have done without the option, so a stale or hand-edited
  file costs a cold start rather than a wrong binding, and supplying an artifact
  can never make a bootable application fail. The refusal is reported through
  the system logger under `RoutesResolver` and names both framework versions and
  the Elysia the artifact was generated against; the selector returns that
  decision — the invokers or the reason for their absence, and the artifact's own
  release stamp when it adopted them — so the boot publishes the same sentence in
  its own record instead of restating the rule. That stamp is `null` for every
  other case, including a refusal, because a refused artifact names a release
  this boot is not. `elysia` is
  recorded as provenance rather than re-read at run time: the supported Elysia
  range is already enforced by the peer dependency and by
  `routing/native-route.ts`'s structural guard, and reading an installed
  manifest at bootstrap would add a resolution this package does not otherwise
  need.
- `AponiaApplicationOptions.descriptors` accepts the descriptor artifact
  `aponia build` writes, and `modules/module-descriptor-artifact.ts` selects the
  root module from it before anything is compiled. The two artifacts are refused
  the same way for the same reason, but not with the same consequence: an invoker
  artifact substitutes one handler at a time, while a descriptor artifact _is_
  the module graph, so the choice is made once and applies to the whole
  application. A descriptor is used only when the artifact is stamped with this
  release, carries a module record, and holds a declaration for the name of the
  module the application passed; every other case lowers that module from its
  decorators, so a stale, foreign, truncated, or hand-edited file costs the
  lowering the descriptor was meant to remove and never a boot that cannot start.
  The lookup is by class name because that is what the artifact is keyed by, and
  it is also what closes the rename hole: a root renamed since the last build has
  no entry, so the entry left behind cannot boot a graph the application no
  longer declares. The choice is reported under `RoutesResolver`, once, whichever
  way it went, because an application booting from data has to be able to say
  which graph served it. The selection carries the artifact's own release stamp
  beside it, and that stamp is `null` in every case where no artifact was adopted
  — refused, absent, or a descriptor the caller passed instead of a class, which
  names the graph itself and was emitted by no build. A root passed as a
  descriptor rather than as a class
  names the graph itself, so the artifact is not consulted, and a structural
  `isModuleDefinition` guards the selected entry rather than trusting the option's type:
  a JavaScript caller has no type checker, and a truncated descriptor reaching
  the graph compiler is the one outcome this option must never cause.
- `RequestContextModule.forRoot()` returns one frozen registration per
  normalized header and caches it; repeated calls are the same module, provider,
  and `AsyncLocalStorage`, and the first call's `generate`/`echo` options win.
  `AuthModule` and `TenantModule` both import it. `bootstrapAponiaApplication`
  locates the owning module by walking the compiled graph when root visibility
  does not reach it, so the ambient accessor for request-scoped providers is set
  even when an intermediate module does not re-export `RequestContextService`.
  One registration per application: a second header creates a second storage no
  single service token can disambiguate.
- `bootstrapAponiaApplication` attaches one boot record to the native application
  it returns, under `Symbol.for("aponia.application.diagnostics")`, and
  `getApplicationDiagnostics` is its only reader. The property is non-enumerable,
  non-writable, and non-configurable, and the record is frozen: this is a seam,
  not shape, because Elysia composes by walking an instance's keys, and an
  application no boot produced — a plain `Elysia`, a plugin instance — must read
  as `undefined` rather than as an empty record. The record is attached once the
  container holds every plan and before the gateway work, and it states what the
  boot decided and mounted: the release, whether the graph it served was
  `"declared"` or `"decorated"` — decided by the shape of the root
  `selectRootModuleDescriptor` resolved, never by re-reading the artifact:
  `"declared"` when that root is a `ModuleDefinition`, and `"decorated"` when it
  is a class or a dynamic module, both of which the boot lowers — the invoker
  artifact's verdict with the selector's own reason, which release supplied each
  artifact the boot adopted and `null` for one it did not, so a hand-written
  descriptor is never reported as generated data, the root `compileRootModule`
  returned, every compiled plan its controllers mounted with the binding that
  serves it, every route a controller mounted itself (a controller that carries
  no compiled plan — a direct registration callback, or the plugin a low-level
  descriptor builds — contributes to `callbackRoutes` instead, because its routes
  have a method and a path and neither the module nor the controller that mounted
  them anywhere else), the application's own enhancer declaration, which no
  plan carries because a plan states only what its route declares, which halves
  of the interceptor lifecycle each resolved interceptor class implements — read
  from the instance the container resolved while that class mounted rather than
  from the class token's `prototype`, because a half written as a class field is
  an own property of the instance and of no token, and copied so the record never
  lends out the map the boot was still filling — and the
  `WeakMap` the default mapping records its answers in. That last field is the
  record's one live fact rather than a decision the boot made: it is published as
  the boot handed it over — not copied, because copying would publish a snapshot
  of a table still being written — and it is per boot, so two applications built
  from one module class never share one. Which binding
  serves a plan is the mount's own decision, never a consumer's re-derivation:
  `registerCompiledElysiaRoutes` returns the property keys a supplied invoker
  bound, and the boot hands that set to the record. Consumers
  project this record; they never re-apply a selector's rule to reach the same
  answer. A second symbol-keyed seam rides the same instance: the boot also
  attaches its container under `Symbol.for("aponia.application.container")` as
  `application-container.ts`'s `attachApplicationContainer`, with the same three
  flags and the same reader discipline, and it is what
  `AponiaApplication.get` reads a token through — a wrapper no boot
  produced holds no container and raises `MISSING_PROVIDER`. The third seam rides
  the application's own `store` rather than its instance, because its consumer
  reaches the application from inside a request: `publishApplicationOnStore`
  writes the application onto `application.store` under
  `Symbol.for("aponia.application.native")` with the same three flags, and
  `getApplicationFromStore` is its reader on the barrel — the one internal
  export that appears there, because the consumer is `@aponiajs/devtools` rather
  than an application, and Elysia hands a request context the `store` and not the
  instance. `src/application/application-diagnostics.spec.ts` pins the publication, the
  absence a plain `Elysia` reads, and the early return that leaves a value with no
  `store` unpublished rather than throwing.
- `defineControllerRoutes` is the descriptor path's counterpart to
  `@Controller()` and its route decorators: it compiles `RoutePlan` values
  through the same lowering a decorated controller uses, so a declared
  controller reaches the same native version guard, duplicate-route check,
  startup logging, and `invokers` lookup. A plan never registers itself on
  Elysia — `routing/native-route.ts` stays the only module that calls the native
  route API. The two facts decorators read from emitted metadata are declared
  instead: `takesContext` (omitted means the handler receives nothing) and
  `promiseCapable` (omitted means Promise-capable, the direction that cannot
  change what a lifecycle hook observes). `compileRoutePlan` synthesizes
  `declaredParameterCount` rather than leaving it undefined, because
  `undefined` sends the runtime's whole-context fallback back to reading the
  handler's own source, which is the inference this path removes.
- `registerCompiledElysiaRoutes` rejects a route handler that is a class
  constructor with `INVALID_CONTROLLER` while the controller mounts. A class
  passes the callable check and then throws a raw engine message on every
  request, so the guard must run before an invoker is selected for that route.
- `toElysiaSchema` unwraps a validation model to the raw validator Elysia
  receives. Cookie validators and every member of a status-specific response map
  pass through that boundary. A Standard Schema validator and a TypeBox schema
  each satisfy Elysia's `AnySchema` on their own, so the boundary narrows nothing
  and no other file in the workspace may assume TypeBox.
- Decorated modules, controllers, and `@Validation()` model classes are the
  normal application path. Resolve each validation model once inside route
  registration, pass its exact raw validator to Elysia, and keep direct
  validators plus native controller registration as escape hatches. Never add
  model reflection or validation work to the request hot path.
- `HandlerContext` and `ResponseStatus` lower model classes through a type-only
  Standard Schema projection. Keep that projection aligned with runtime route
  lowering, including status-specific response maps; it must never read model
  metadata or construct validators.
- A direct `registerRoutes` callback may return its fluent Elysia chain to
  preserve the route contract for Eden, or return `void` for compatibility. It
  must never return a different Elysia instance.
- `controller` is the concise direct-registration facade. Its callback is
  the native escape hatch when Elysia inference is more useful than decorator
  metadata; `defineController` remains the advanced descriptor API.
- `HttpError` serializes application failures as RFC 9457 Problem Details. Its
  response never includes its stack or cause, and the `httpErrors` factory set
  must cover every 4xx and 5xx status exported by the supported Elysia version.
- `HandlerContext` merges plugin types the way Elysia's own `.use()` does:
  `~Singleton` for `decorator`, `store`, `derive`, and `resolve`, plus
  `~Ephemeral` derives and resolves. `~Volatile` stays excluded because a
  plugin-local derive never reaches a controller mounted beside the plugin.
  Runtime and type must move together.
- The first type argument accepts either a schema or the plugins. An
  all-optional `InputSchema` also matches an Elysia instance, so the conditional
  tests the plugin shape first.
- `definePlugin` exposes the plugin on a real `plugin` property, never a
  phantom type, so the value is inspectable at runtime.
- Verify a fallback controller's `buildPlugin` result is a real `Elysia`
  instance and raise `INVALID_CONTROLLER` when it is not.
- A gateway is a class provider, declared or decorated. Bootstrap compiles the
  plan a provider carries when it has one and otherwise reads
  `@WebSocketGateway()`/`@SubscribeMessage()` off `useClass`; either way it
  resolves the existing provider token through `resolveModuleProvider` and never
  constructs a second instance. Both readings produce the same compiled plan, so
  a duplicate path, a duplicate event, and every other rejection come from one
  check at one moment with one code. `defineWebSocketGateway` is the
  descriptor path's counterpart to those decorators: a plan never registers
  itself, and `websockets/websocket-gateway.ts` stays the only module that calls
  `application.ws()`. A plan states only what a decorator records as metadata —
  path, handlers with their parameter bindings, server properties —
  because `afterInit`, `handleConnection`, and `handleDisconnect` are resolved
  from the instance while the gateway is bound and a plan has nothing to add.
- Canonical gateway paths and message events are unique before routes mount.
  One gateway maps to one native `application.ws()` route. A collision with a
  configured or plugin-provided native WS route must fail deterministically.
  Elysia 2 carries no WebSocket support in its core entrypoint: `.ws()` throws
  while the router builds — at `listen()`, far from the gateway that declared
  the route — unless the `websocket` capability from `elysia/websocket` is
  mounted first. Bootstrap mounts it on the root application once, before the
  registration call, whenever at least one gateway is declared, so
  `@WebSocketGateway()` stays one declaration rather than a pair an application
  has to remember. It is mounted there rather than in
  `registerWebSocketGateways`, whose contract is to register the routes a
  plan describes and which is handed applications that carry nothing else.
- Compile `@MessageBody()` and `@ConnectedSocket()` arguments during bootstrap.
  Preserve `undefined` as no response and every other value as data;
  `WsResponse`, Promise, generator, and async-generator results retain their
  documented behavior.
- WebSocket exception frames expose only a stable code and safe message.
  `@WebSocketServer()` receives the root Elysia application before
  `afterInit`; connection and disconnection lifecycle return values are never
  sent to clients.
- `inspectAponiaApplication` is a projection, never a second compiler. It runs
  bootstrap's own lowering (`compileRootModule`, then `createContainer`, then
  `compileWebSocketGateways`) and reads the resulting descriptors, so it
  constructs no provider and no controller instance and raises the same
  `AponiaError` codes bootstrap raises for the same application. Give it new
  data by reading a descriptor, never by re-deriving compilation.
- Inspection output is plain, deeply frozen, and JSON-serializable: no
  validator, function, class instance, or raw symbol may reach it. Symbol
  module identities and symbol handler property keys are projected with
  `String(symbol)`, which keeps the `Symbol(description)` marker readable.
- Inspection ordering is part of the contract. Modules keep graph order,
  providers and gateway events keep declaration order, routes sort by path,
  method, controller, handler, and module, and gateways sort by canonical path.
  Comparisons stay code-unit based so every runtime orders identically.
- A controller mounted through the low-level descriptor path builds its routes
  in a callback that needs an instance, so it is listed in its module's
  `controllers` and contributes no `routes` entry. Controllers bootstrap would
  refuse still fail inspection with `UNSUPPORTED_CONTROLLER`.
- Inspection reads each provider's dependencies through `getProviderDependencies`
  from `@aponiajs/core`, the same function the container resolves through. Never
  restate that switch here; a new provider kind must land in one place.

## Elysia version compatibility

The peer dependency is an exact pin, `elysia: "2.0.0-rc.4"`, beside
`typebox: "^1.4.6"`. Every workspace manifest must declare the same pin. A pin
that disagrees makes Bun install two copies, and a controller typed against one
is not assignable to the other. The Elysia pin is exact rather than a caret
because `^2.0.0-rc.4` also accepts `2.0.0-exp.64`: semver compares
prerelease identifiers as strings, and `exp` sorts above `beta`, so a caret
would install an experiment release. `typebox` is a peer because Elysia 2
declares it as one and no longer re-exports `TSchema` from its root.

Elysia 2 is the supported release. Its changes were verified by running
`2.0.0-rc.4`, not by reading the release notes, because the published docs
were still 1.x:

| Call site                                                                                       | Elysia 2                                                                                           |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `routing/native-route.ts`                                                                       | `route(method, path, hook, handler)`; the hook is the third argument                               |
| `routing/route-compiler.ts` (`TSchema`)                                                         | no longer root-exported; import from `typebox`                                                     |
| `routing/route-compiler.ts` (`AnySchema`)                                                       | now `TypeBoxSchema \| StandardSchemaV1Like`                                                        |
| `interfaces/route-context.interface.ts` (`SingletonBase`, `MergeElysiaInstances`, `EventScope`) | no longer root-exported; import from `elysia/types`                                                |
| `interfaces/route-context.interface.ts` (`~Singleton`/`~Ephemeral` `resolve` keys)              | `resolve` removed; its timing folded into `derive`                                                 |
| `interfaces/websocket-gateway.interface.ts` (`ElysiaWS<Context, Route>`)                        | one type argument; `ElysiaWS<Route>` in `elysia/ws`                                                |
| `routing/http-error.ts` (`InvertedStatusMap`)                                                   | renamed to `StatusMapBack`                                                                         |
| `routing/http-error.ts` (`ElysiaCustomStatusResponse`)                                          | renamed by Elysia to its own custom-status class, read in `exceptions/default-exception.filter.ts` |
| `interfaces/application.interface.ts` (`ElysiaConfig`)                                          | no longer carries `aot`; needs at least two type arguments                                         |

`docs/platforms/elysia-compatibility.md` is the user-facing half of this. Update both
together, and re-verify against a real install rather than the blog post.

## Tests

`src/**/*.spec.ts` under Bun, `test/*.conformance.ts` under Vite+.
Prefer building an application with `AponiaFactory.create` and asserting through
`application.handle(new Request(...))`.

`src/plugins/plugin-context.spec.ts` and `src/plugins/plugin-definition.spec.ts` hold
compile-time assertions beside their runtime cases; they fail `bun run check`
when a plugin type is lost or widened. Keep both lanes in step when the context
mapping changes, and document behavior in
[`docs/platforms/native-plugins.md`](../../docs/platforms/native-plugins.md).

WebSocket behavior belongs in `src/websockets/websocket-gateway.spec.ts`, with the public
contract mirrored in `test/websocket-gateway.conformance.ts` and a real
socket path in `examples/websockets/`.

Inspection behavior belongs in `src/inspection/inspection.spec.ts`, mirrored in
`test/inspection.conformance.ts`. Cover shapes, ordering, frozen-ness,
serialization, and the `AponiaError` codes inspection shares with bootstrap;
assert on codes, never on message text.

Probe and stop-signal behavior belongs in `src/health-probes.spec.ts` and
`src/graceful-shutdown.spec.ts`, with the public contracts mirrored in
`test/production-lifecycle.conformance.ts`. Neither case may send the lane a
real signal, so the installer is read through its `ShutdownSignalTarget` seam and
the two cases that do reach the real `process` restore the listeners they found.
The one property no in-process case can hold — that a real process answers a real
`SIGTERM`, finishes its teardown, and only then ends — lives in
`test/fixtures/shutdown-signal-app.ts`, a process a case spawns rather than a
case's own runner. That directory holds applications a case runs, never a test
file: Bun's default glob does not collect it, and a fixture added there must be
run only through `Bun.spawn` or `Bun.spawnSync`.
