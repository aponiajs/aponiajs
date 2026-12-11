# Migrating from NestJS

Move one feature at a time. Keep its module and service boundaries, choose an AponiaJS platform, then update the route contracts and verify the feature through the managed application. Use the package and tooling mappings below for a standard application or a workspace.

## Packages

Start with the framework imports and the packages the first feature needs. Choose an equivalent by the responsibility it owns. Infrastructure such as an existing database client can stay behind the application's providers.

| NestJS dependency or responsibility                      | AponiaJS entrypoint                                                                                                                                          |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@nestjs/common`                                         | `@aponiajs/common` for decorators and shared contracts.                                                                                                      |
| `@nestjs/core`                                           | `@aponiajs/core` for the container and graph. Import the application factory from the platform.                                                              |
| `@nestjs/platform-express` or `@nestjs/platform-fastify` | `@aponiajs/platform-elysia`, `@aponiajs/platform-hono`, `@aponiajs/platform-h3`, `@aponiajs/platform-node`, or `@aponiajs/platform-deno`.                    |
| `@nestjs/config`                                         | `@aponiajs/config` for `.env`, namespaces, and `ConfigService`, or `provideConfiguration` from `@aponiajs/common` for direct injection of a validated value. |
| `@nestjs/swagger`                                        | `@aponiajs/openapi`.                                                                                                                                         |
| `@nestjs/terminus`                                       | `@aponiajs/terminus` for health indicators and aggregated checks. Use the `health: true` option for the platform's readiness and liveness probes.            |
| `@nestjs/websockets`                                     | Gateway decorators in `@aponiajs/common` and socket types from the selected platform.                                                                        |
| `@nestjs/bull` or `@nestjs/bullmq`                       | `@aponiajs/queue` for process-local jobs.                                                                                                                    |
| TypeORM or Prisma                                        | Adapt the existing client behind a provider or use `@aponiajs/database` for Drizzle.                                                                         |

See [Published packages](../reference/packages.md) for the full catalog and [@aponiajs/terminus](../../packages/terminus/README.md) for the health indicators.

## Boot

Replace the factory import in `main.ts` while keeping `AppModule` as the root. The managed factory compiles the graph and mounts the application before `listen()` opens a port.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

const app = await AponiaFactory.create(AppModule);
await app.listen(3000);
```

After the boot succeeds, existing controller paths are available on port `3000`. During migration, a local duplicate registration fails with `DUPLICATE_PROVIDER`, and an unreachable dependency fails with `MISSING_PROVIDER`. Check the importing module and the provider's export first. See [Dependency injection](./dependency-injection.md#failures).

Boot lowers decorated classes into frozen descriptors. Applications and generators can also supply the descriptors directly with `defineModule` and the platform's controller helpers, such as `defineControllerRoutes` on Elysia. Both forms use the same module graph and provider resolution. See the [descriptor example](../../examples/descriptors/README.md).

If a library already uses `forRoot()`, return `dynamicModule({ module, providers })`. The helper derives `id` from the class name and creates an `instanceId`. Callers may supply either field explicitly. A registration may also return `Promise<DynamicModule>`. The Elysia application, its native boot, its standalone context, and `LazyModuleLoader` await it. Passing an unresolved async import to the synchronous `compileRootModule` raises `INVALID_MODULE`.

### Choosing the runtime

Import the factory from the package that owns your chosen runtime. Each platform binds its own host. For example, to serve the same module on Hono, use this entrypoint.

```ts
import { AponiaFactory } from "@aponiajs/platform-hono";
import { AppModule } from "./app.module.ts";

const app = await AponiaFactory.create(AppModule);
await app.listen(3000);
```

| Need                                     | Use                                                                               |
| ---------------------------------------- | --------------------------------------------------------------------------------- |
| An HTTP application on Elysia            | `AponiaFactory.create` from `@aponiajs/platform-elysia`.                          |
| An HTTP application on Hono or H3        | `AponiaFactory.create` from `@aponiajs/platform-hono` or `@aponiajs/platform-h3`. |
| A worker or command without a listener   | `AponiaFactory.createApplicationContext` from `@aponiajs/platform-elysia`.        |
| Nitro, Web Fetch, or AWS Lambda delivery | Boot on a platform, then forward requests through its delivery adapter.           |

See [Platform parity](../platforms/platform-parity.md) for the behavior each runtime supports and [HTTP platforms and delivery adapters](../platforms/adapters.md#delivery-adapters) for the forwarding options.

## The application object

`AponiaFactory.create` returns a managed application with `handle`, `tryHandle`, `listen`, `getUrl`, `get`, `getHttpAdapter`, `getHttpServer`, and `close`. Prefer factory options for settings you already know at boot. The configuration methods record changes for `init()`. If any were recorded, `init()` runs boot again with the merged settings. An unsupported platform capability raises `UNSUPPORTED_PLATFORM_FEATURE`. Nitro and serverless delivery adapters forward requests to the managed application through their own smaller interfaces.

| NestJS operation                     | How to migrate it                                                                                                                                                      |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NestFactory.create(AppModule)`      | Call `AponiaFactory.create(AppModule)` from the chosen platform.                                                                                                       |
| `app.init()`                         | Call `app.init()` after setting managed application options through methods. With no surface changes, the existing boot is reused.                                     |
| `app.listen(port)`                   | Call `app.listen(port)`. It resolves to the managed application.                                                                                                       |
| `app.getUrl()`                       | Call `app.getUrl()` after listening. An earlier call raises `APPLICATION_NOT_LISTENING`.                                                                               |
| `app.getHttpAdapter().getInstance()` | Call `app.getHttpAdapter()` to access the runtime's application object directly.                                                                                       |
| `app.getHttpServer()`                | Read the native server after `listen()`. On Hono and H3 it is the Bun server; on Node it is the Node `http` server; on Deno it is the `Deno.serve` server.             |
| `app.enableShutdownHooks()`          | Call `app.enableShutdownHooks()` or pass `{ shutdownSignals: true }` to `listen()`.                                                                                    |
| `app.useGlobalGuards(...)`           | Use the same method. `useGlobalInterceptors`, `useGlobalPipes`, and `useGlobalFilters` are also available.                                                             |
| `app.setGlobalPrefix("api")`         | Set `app.setGlobalPrefix("/api")` or pass `prefix: "/api"` to the factory.                                                                                             |
| URI versioning                       | Declare the version with `@Version()` on the controller or method. The platform mounts its `/vN` path.                                                                 |
| Header or custom versioning          | Use `app.enableVersioning({ type: "header", header: "x-api-version" })` or `{ type: "custom", extractor }`. The `versioning` factory option accepts the same settings. |
| `app.enableCors(options?)`           | Call `app.enableCors(options?)` or set `cors` in the factory options.                                                                                                  |
| Security headers                     | Call `app.useSecurityHeaders(options?)` once, before `init()`.                                                                                                         |
| `app.useBodyParser(...)`             | Set `maxBodyBytes` on Hono or H3. On Elysia, use the native runtime's body handling.                                                                                   |
| `app.use(middleware)`                | Register `AponiaMiddleware` with a module's `configure(consumer)` or mount a native plugin.                                                                            |
| `app.useWebSocketAdapter(adapter)`   | Choose the platform that supplies the gateway binding.                                                                                                                 |
| `app.useLogger(logger)`              | Call `app.useLogger(logger)`. Use `flushLogs()` for buffered logs.                                                                                                     |
| `app.resolve(token)`                 | Use `app.get(token)` for singletons visible to the root. Scoped lookup belongs in an active request or a module reference with a context id.                           |
| `app.close()`                        | Call `app.close()` to shut down. Repeated calls are safe.                                                                                                              |

## What maps directly

Keep the module, controller, and service declarations. `@Module`, `@Controller`, `@Injectable`, `@Inject`, `@UseGuards`, `@UseInterceptors`, `@UseFilters`, `@UsePipes`, `@SetMetadata`, `applyDecorators`, `@Catch`, `@Body`, `@Query`, `@Param`, `@Headers`, `@Ip`, `@All`, `@Header`, `@HttpCode`, and HTTP method decorators use familiar names. `@Injectable()` enables emitted constructor types and can specify a scope. Module exports still determine provider visibility.

Provider objects keep `provide` with `useClass`, `useValue`, `useFactory`, or `useExisting`. A class registered through decorators can use reflected dependencies. Give a hand-written descriptor its dependencies explicitly. `ConfigurableModuleBuilder` generates the registration methods and options token. The shared lowering uses `design:paramtypes` for factory class dependencies and awaits options before validating them. Use the plugin package's `forRoot` method in new code. Where a legacy `register` alias is documented, it delegates to that method. See [Configurable modules](./dependency-injection.md#configurable-modules).

## Injection scopes

Keep the numeric `Scope` constants used in Nest. `Scope.DEFAULT` is `0`, `Scope.TRANSIENT` is `1`, and `Scope.REQUEST` is `2`. Replace legacy Aponia strings `"singleton"`, `"transient"`, and `"request"`. The compatibility reader normalizes them and warns once per spelling.

Request scope follows the dependency chain to providers and controllers. Request-scoped and transient instances skip the application lifecycle hooks. To share a request-scoped provider for a group of requests, set `{ scope: Scope.REQUEST, durable: true }`. Register a `ContextIdStrategy` with `ContextIdFactory.apply(...)` to map requests onto one parent context id for the durable provider.

`REQUEST`, `CONTEXT`, and `INQUIRER` are injectable tokens from `@aponiajs/core`. They identify the active request object, its context, and the provider that asked for the dependency. Use `ContextIdFactory.create()` or `ContextIdFactory.getByRequest(request)` to obtain a context id. `ModuleRef.registerRequestByContextId(request, contextId)` associates a request with that id. See [Scopes](./dependency-injection.md#scopes).

## Module reference

If a provider needs to resolve dependencies dynamically, inject `ModuleRef` from `@aponiajs/common`. The class is also re-exported from `@aponiajs/core`.

| Call                                             | Lookup or construction                                                                                                                                                                              |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get(X)`                                         | Resolves from the receiving module. An unreachable token raises `MISSING_PROVIDER`.                                                                                                                 |
| `get(X, { strict: false })`                      | Starts lookup from the root module and uses root visibility.                                                                                                                                        |
| `get(X, { each: true })`                         | Returns a frozen array of matches declared in the receiving module, its reachable imports, and global modules, including private providers. Use `strict: false` with `each` to start from the root. |
| `resolve(X)`                                     | Resolves in a fresh context sub-tree.                                                                                                                                                               |
| `resolve(X, contextId)`                          | Resolves in the sub-tree identified by `contextId`.                                                                                                                                                 |
| `create(X, contextId?)`                          | Constructs a fresh instance for a visible class provider outside the cache. For request scope, pass a context id or call it within an active request.                                               |
| `registerRequestByContextId(request, contextId)` | Makes `REQUEST` resolve to that request under the supplied id.                                                                                                                                      |

Use `resolve` and a context id to read a request-scoped provider outside the original request flow. A lookup that requires an active context raises `MISSING_REQUEST_CONTEXT` when one is unavailable.

## Lifecycle events

Keep `onModuleInit`, `onApplicationBootstrap`, `beforeApplicationShutdown`, `onModuleDestroy`, and `onApplicationShutdown` on the module classes, controllers, and singleton providers that own resources. Startup visits deeper imports and globals first and the root last. Within a module, hooks follow the module's own order. Shutdown reverses module order. A startup hook that throws rejects boot. A shutdown hook that throws is logged and later hooks still run. Install process signal handlers with `enableShutdownHooks()` or the `listen` option. See [Lifecycle](./lifecycle.md) for order and probe behavior.

## Enhancements

Keep global enhancer registrations under `APP_GUARD`, `APP_INTERCEPTOR`, `APP_FILTER`, and `APP_PIPE`. Multiple registrations of one token run in declaration order, and an array expands at its declaration. These four tokens are the exception to the duplicate-provider rule.

The tokens declare enhancer registrations. Retrieving one through `application.get(APP_GUARD)` or `ModuleRef.get(APP_GUARD)` raises `MISSING_PROVIDER`. The declaring module resolves each class entry. A request-scoped record such as `{ provide: APP_GUARD, useClass: Guard, scope: Scope.REQUEST }` resolves in its declaring module for each HTTP request. See [Application-level tokens](./enhancers.md#application-level-tokens) for the combined route order.

## Common surface

Check replacements for built-in Nest helpers in `@aponiajs/common`. It exports `HttpException`, `IntrinsicException`, built-in exceptions such as `BadRequestException`, `ValidationPipe`, `StandardSchemaValidationPipe`, `ClassSerializerInterceptor`, `@SerializeOptions`, `StreamableFile`, `VersioningType`, and `VERSION_NEUTRAL`.

`HttpStatus.CREATED` has the numeric value `201`. `@HttpStatus()` also binds the platform's response-status helper. For an RFC 9457 Problem Details response, use `HttpError` from `@aponiajs/common` or its re-export in `@aponiajs/platform-elysia`. A migrated `HttpException` carries its own status and response body. See [Errors](../learn/11-errors.md) for the selection order.

## What changes

Update controllers and runtime integrations after the graph boots. These adaptations change what the client sends or receives, so verify them route by route.

1. **Declare each validation boundary.** Replace `class-validator` decorators and groups with a Standard Schema validator such as Zod, Valibot, or ArkType, or a supported TypeBox schema. Put create, update, and path parameter schemas in separate `@Validation()` classes or pass the raw schemas directly to the route. A declared route schema rejects invalid input with HTTP `422`. `ValidationPipe` reads the Standard Schema or TypeBox validator from the parameter's model metadata. Parameters without such a validator pass through, and a model whose validator is neither kind fails with `INVALID_VALIDATION_MODEL` rather than passing the value through unvalidated. A Standard Schema pipe failure answers HTTP `400`; a TypeBox pipe failure answers HTTP `422`. Check the [validation guide](../learn/07-validation.md) and [platform-specific error bodies](../platforms/platform-parity.md).
2. **Bind the fields the handler needs.** `@Req()` returns the Web `Request`. Use `@Context()` for the entire context. A handler with no parameter decorators can instead declare one context parameter. Annotate with Elysia's `HandlerContext` for native additions or the shared `PlatformRouteContext` on Hono, H3, Node, and Deno. Return a value or a `Response`, throw `HttpError`, or use `@HttpStatus()` to set the response status. See [Request parameters](../learn/06-request-parameters.md).
3. **Adapt enhancers to the AponiaJS contract.** Use `interceptBefore` and `interceptAfter` for Nest interceptor behavior. The platform awaits Promise results. Port RxJS-based interception to these hooks and use the documented [streaming surface](./files.md) for streamed responses. Filters can answer with plain values. See [Execution enhancers](./enhancers.md).
4. **Check the response shape.** `HttpError` and `httpErrors` return `application/problem+json` without the stack or cause. The default route boundary logs an unhandled exception and returns `500` when no filter or native error path answers it. Native Elysia uses its status path for exceptions with a status, including `HttpException`, and the shared Core route handler answers an `HttpException` with its own status and body the same way.
5. **Bind session and host data explicitly.** `@Session()` from `@aponiajs/session` injects the loaded session or a named field. `@HostParam()` injects the host and `@HostParam("tenant")` reads its first label. Route host matching stays with the runtime or application middleware.
6. **Derive mapped input schemas.** `partialSchema`, `pickSchema`, `omitSchema`, and `intersectSchema` call supported `partial`, `pick`, `omit`, and `extend` combinators on the validator. An unsupported operation raises `INVALID_VALIDATION_MODEL`. Put a derived schema in its own model. See [Validation](../learn/07-validation.md).
7. **Move environment parsing to configuration.** Inject a Standard Schema result with `defineConfiguration` and `provideConfiguration`. The provider reads `process.env` by default and raises `INVALID_CONFIGURATION_VALUE` for bad input. Use `ConfigModule` when moving `.env` loading or namespaced settings. See [Configuration](./configuration.md).
8. **Replace host-specific middleware and plugins.** Module middleware uses `AponiaMiddleware`. Register Elysia plugins with `PluginModule` or `definePlugin`. Use `HandlerContext` to type the plugin fields that a controller reads. Hono, H3, Node, and Deno run compiled routes on their own routers. Nitro forwards to the platform you booted. See [Native Elysia plugins](../platforms/native-plugins.md).

## Testing

Port a feature test before migrating the next feature. `Test.createTestingModule` from `@aponiajs/testing` builds the module graph. Send requests through `application.handle` to verify the response without binding a port.

| NestJS test operation                                                        | AponiaJS test operation                                                                                                                              |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Test.createTestingModule({ ... })`                                          | Import `Test` from `@aponiajs/testing`.                                                                                                              |
| `.overrideProvider(X).useValue(value)`                                       | Use `useValue`, `useClass`, `useFactory({ factory, inject })`, or `useExisting` as appropriate.                                                      |
| `.overrideGuard`, `.overrideInterceptor`, `.overrideFilter`, `.overridePipe` | Keep the same override methods.                                                                                                                      |
| `.overrideModule(X).useValue(...)`                                           | Replace the module by class reference. The override rewrites compiled definitions and leaves `forwardRef` imports untouched.                         |
| `.useMocker(token => ...)`                                                   | Supply a mock for the token. Returning `undefined` leaves the token alone.                                                                           |
| `.setLogger(logger)`                                                         | Set the logger used by `createAponiaApplication`.                                                                                                    |
| `.compile()`                                                                 | Await `.compile()` before reading providers or creating the application.                                                                             |
| `moduleRef.get(X)`                                                           | Use `.get(X)` for an ordinary provider and `.resolve(X, contextId?)` for request scope. Omitting the context id creates a fresh sub-tree.            |
| `moduleRef.createNestApplication()`                                          | Call `moduleRef.createAponiaApplication(options?)`.                                                                                                  |
| `await app.init()`                                                           | Call `await app.init()` when mounting was deferred with `deferInit: true`. `handle()` and `listen()` also mount a deferred application on first use. |
| `request(app.getHttpServer()).get("/x")`                                     | Call `application.handle(new Request("http://localhost/x"))`.                                                                                        |

`HttpAdapterHost.httpAdapter` is `undefined` immediately after `compile()`. See [Testing an application](./testing.md) for an executable test and teardown.

## CLI

Move project metadata before generating code. Install the CLI, then translate the relevant fields from `nest-cli.json` into `aponia-cli.json`. Keep project names, `root`, `sourceRoot`, `entryFile`, and per-project settings aligned with the existing directories. Use AponiaJS schematics for the migrated application. The verified Nest defaults are TypeScript, `sourceRoot: "src"`, `entryFile: "main"`, `exec: "node"`, empty `projects` and `generateOptions`, and `monorepo: false`. Nest defaults to a `tsc` builder with optional `configPath`, empty `plugins` and `assets`, and disabled `webpack` and `manualRestart`. See [CLI configuration](../tooling/cli.md#configuration) for supported fields and Bun defaults.

```bash
bun add --global @aponiajs/cli
```

| NestJS CLI                     | AponiaJS CLI                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------ |
| `nest new`                     | `aponia new` or `bun create aponia`                                                              |
| `nest generate resource users` | `aponia generate resource users`                                                                 |
| `nest generate module users`   | `aponia generate module users`                                                                   |
| `nest generate library shared` | `aponia g library shared` for a workspace library, or add `--publish` for a publishable package. |

If your Nest workspace already uses `apps/` and `libs/`, keep those roots and configure each project in `aponia-cli.json`. If you are expanding a standard AponiaJS application, preview `aponia g app admin --dry-run` before running `aponia g app admin`. The first addition moves the original application's source, `scripts/`, `test/`, and `dist/` where present under `apps/<original>`. It records both projects with `monorepo: true`. The original stays the default project, and root application scripts delegate to its new directory. Root dependencies and Bun configuration stay at the workspace root. The CLI rejects occupied targets, symbolic link directories, and relative imports crossing from moved files to files that stay at the root. Check custom script paths and tooling references after the move.

Preview component generation with a specific project before writing files.

```bash
aponia generate resource users --project admin --dry-run
```

Check that the listed `CREATE` and `UPDATE` paths are in the `admin` project. Run the same command without `--dry-run` when the plan is correct. Command flags take precedence over the selected project's `generateOptions`. Project options take precedence over root `generateOptions`.

The `--collection` flag takes precedence over `collection` in `aponia-cli.json`. When no collection is set, or the file sets `@aponiajs/schematics`, the CLI uses its native templates. Explicit `--collection @aponiajs/schematics` loads the Nest-compatible collection factories. A selected custom collection resolves its `collection.json` and runs the named factory. A missing collection or schematic fails the command. Use collection code from a workspace you trust. See [Generate](../tooling/cli.md#generate) for flags and precedence.

## Not available

Express and Fastify middleware depend on their original host APIs. Port those integrations to module middleware or to the native host you select. WebSocket gateways send the documented `{ event, data }` envelope. Socket.IO namespaces, rooms, and acknowledgement callbacks need an application-owned transport. Elysia exposes its native `ElysiaWS` type, while Hono, H3, Node, and Deno expose `GatewaySocket` with `emit`. A WebSocket gateway needs a host that handles upgrades. See [WebSocket gateways](../platforms/websockets.md) for supported hosts.

Use [Microservices](../services/microservices.md) for message transports, [Delivery adapters](../platforms/adapters.md#delivery-adapters) for Web Fetch and AWS Lambda, and [Views](./views.md) for Blade templates.

## Documented deviations

The application conventions carry over with the following differences in ownership, infrastructure, and tools.

| NestJS convention                                                                                        | AponiaJS convention                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_GUARD`, `APP_INTERCEPTOR`, `APP_PIPE`, `APP_FILTER`, and `ModuleRef` are defined in `@nestjs/core`. | Definitions live in `@aponiajs/common` to preserve the dependency direction. `@aponiajs/core` re-exports them.                                                    |
| The surveyed official libraries build from `lib/`.                                                       | The framework workspace builds from `src/` with one public barrel at `src/index.ts`.                                                                              |
| Contracts may live in an `interfaces/` directory, a flat interface file, or a local `*.types.ts`.        | Type-only contracts use `interfaces/<original-basename>.interface.ts` by owner. Runtime values used across the implementation and contracts get a constants file. |
| Memory refresh-token and revocation stores appear as examples.                                           | AponiaJS ships bounded `memory-refresh-token.store.ts` and `memory-revocation.store.ts`. Applications own distributed storage.                                    |
| Jest and Supertest commonly exercise an application.                                                     | The default lane uses Bun and `application.handle`, with a separate Vite+ conformance lane for this framework.                                                    |
| The standard starter follows Nest's runtime and testing defaults.                                        | Bun is the default. `--type esm` and `--type cjs` opt into compatible starters with Vitest and Jest, respectively.                                                |
| `HttpStatus` is a status enum.                                                                           | `HttpStatus` provides the numeric status set and the parameter decorator.                                                                                         |
| `SwaggerModule` exposes static helpers.                                                                  | `@aponiajs/openapi` has a static surface and mounts the document through module registration.                                                                     |

## Verified sources

These references were pinned on 2026-11-24. Use the revisions when verifying a NestJS path, signature, or default from this guide.

| Source                                                                | Revision                                                                                                                                | What it pins                                              |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| [`nestjs/docs.nestjs.com`](https://github.com/nestjs/docs.nestjs.com) | [`8decee4911aacaabfbd7d8c67a48af350c560501`](https://github.com/nestjs/docs.nestjs.com/commit/8decee4911aacaabfbd7d8c67a48af350c560501) | Every documentation path in this page                     |
| [`nestjs/nest`](https://github.com/nestjs/nest) v11.1.6               | [`35c3ded6dbf3f23f917ae88d0ed966932788cae6`](https://github.com/nestjs/nest/commit/35c3ded6dbf3f23f917ae88d0ed966932788cae6)            | `Scope`, `ModuleRef`, lifecycle ordering, testing builder |
| `@nestjs/cli` 12.0.15                                                 | [`32eaf76c7de0f8fbb63d4a313d5109c0308c1115`](https://github.com/nestjs/nest-cli/commit/32eaf76c7de0f8fbb63d4a313d5109c0308c1115)        | `aponia-cli.json` defaults and builder names              |

`@nestjs/common@11.1.6/interfaces/scope-options.interface.d.ts` declares `DEFAULT = 0`, `TRANSIENT = 1`, and `REQUEST = 2`.

## Documentation paths

Look up the following files in the pinned Nest documentation revision. The paths reflect that tree, including the application pages that older articles list under `content/techniques/`.

### Fundamentals

| Topic                   | Path                                                                    |
| ----------------------- | ----------------------------------------------------------------------- |
| Controllers             | `content/controllers.md`                                                |
| Providers and injection | `content/components.md`, `content/fundamentals/dependency-injection.md` |
| Modules                 | `content/modules.md`, `content/fundamentals/dynamic-modules.md`         |
| Middleware              | `content/middlewares.md`                                                |
| Exception filters       | `content/exception-filters.md`                                          |
| Pipes                   | `content/pipes.md`                                                      |
| Guards                  | `content/guards.md`                                                     |
| Interceptors            | `content/interceptors.md`                                               |
| Custom decorators       | `content/custom-decorators.md`                                          |
| Injection scopes        | `content/fundamentals/provider-scopes.md`                               |
| Circular dependency     | `content/fundamentals/circular-dependency.md`                           |
| Module reference        | `content/fundamentals/module-reference.md`                              |
| Lifecycle events        | `content/fundamentals/lifecycle-events.md`                              |
| Execution context       | `content/fundamentals/execution-context.md`                             |
| Unit testing            | `content/fundamentals/unit-testing.md`                                  |
| Lazy modules            | `content/fundamentals/lazy-loading-modules.md`                          |
| Application context     | `content/application-context.md`                                        |

### Application, data, HTTP, and security

| Topic              | Path                                                               |
| ------------------ | ------------------------------------------------------------------ |
| Configuration      | `content/application/configuration.md`                             |
| Validation         | `content/application/validation.md`                                |
| Serialization      | `content/application/serialization.md`                             |
| Task scheduling    | `content/application/task-scheduling.md`                           |
| Queues             | `content/application/queues.md`                                    |
| Events             | `content/application/events.md`                                    |
| Logging            | `content/application/logger.md`                                    |
| HTTP client        | `content/application/http-client.md`                               |
| Caching            | `content/data/caching.md`                                          |
| Database overview  | `content/data/overview.md`                                         |
| Drizzle            | `content/data/drizzle.md`                                          |
| Versioning         | `content/http/versioning.md`                                       |
| Cookies            | `content/http/cookies.md`                                          |
| Sessions           | `content/http/sessions.md`                                         |
| Security headers   | `content/security/helmet.md`                                       |
| Compression        | `content/http/compression.md`                                      |
| Uploads            | `content/http/file-upload.md`                                      |
| Streaming          | `content/http/streaming-responses.md`                              |
| Server-sent events | `content/http/server-sent-events.md`                               |
| Authentication     | `content/security/authentication.md`                               |
| Authorization      | `content/security/authorization.md`                                |
| Passport           | `content/recipes/passport.md`                                      |
| Swagger            | `content/openapi/introduction.md`, `content/openapi/decorators.md` |
| Health checks      | `content/reliability/terminus.md`                                  |
| Locks              | `content/reliability/locks.md`                                     |
| MVC                | `content/http/mvc.md`                                              |
| Serverless         | `content/faq/serverless.md`                                        |

### Transport and workspace

| Topic         | Path                                                                 |
| ------------- | -------------------------------------------------------------------- |
| Microservices | `content/microservices/basics.md`                                    |
| GraphQL       | `content/graphql/quick-start.md`, `content/graphql/resolvers-map.md` |
| WebSockets    | `content/websockets/gateways.md`                                     |
| Workspaces    | `content/cli/workspaces.md`                                          |
| Libraries     | `content/cli/libraries.md`                                           |
| `nest new`    | `content/first-steps.md`                                             |
| CLI usage     | `content/cli/usages.md`                                              |

## Verified library matrix

Match the Nest package you are replacing to its version and recorded commit. For releases whose npm manifests omit `gitHead`, use the listed release tag.

| Nest package             | Version | Commit                                                    |
| ------------------------ | ------- | --------------------------------------------------------- |
| `@nestjs/config`         | 12.1.1  | `0b7e9b25c2993547c8c8276d18af6976980455c7`                |
| `@nestjs/jwt`            | 12.0.5  | `11a32a6a01fb90c6bdd941186d85078b9e6d55d4`                |
| `@nestjs/throttler`      | 6.8.0   | tag `v6.8.0` = `919f9c7613d8eec5b991a1ec65630a506749d98d` |
| `@nestjs/terminus`       | 12.2.0  | `65c11ea838ebf745c3dad22ca837b18c49b403cb`                |
| `@nestjs/cache-manager`  | 12.0.5  | `5225db57e4812749a80e7aa251ec0d9c8e23da57`                |
| `@nestjs/bullmq`         | 12.0.2  | `e1161aa41c204d583d8d4869a6234efc942464c8`                |
| `@nestjs/passport`       | 12.0.2  | `72aba26b99902d0ce37086a18d4d4ab916652400`                |
| `@nestjs/swagger`        | 12.1.2  | `49ace31c3ea82d44287e8749f8eeafadc91243be`                |
| `@nestjs/schedule`       | 12.0.4  | `9cab45d743760d59cc3a1f1de7ea16850c2acb6c`                |
| `@nestjs/event-emitter`  | 12.0.3  | `fe03a9ef9034541c20fe530a3c40b45990ed3137`                |
| `@nestjs/testing`        | 12.6.0  | `1e890042e3b8bd7b19eab88d09d13a9a5297ad50`                |
| `@nestjs/http-client`    | 0.0.3   | tag `0.0.3` = `2a13ae2470ffefe70056f9bb23d5bfae51cd0134`  |
| `@nestjs/authentication` | 0.1.7   | `5ecc23436ca82794eeb84c970190d05c03f275da`                |
| `@nestjs/authorization`  | 0.1.4   | `d418075b9548c5d864926d645e3bd01d62d53a0c`                |
| `@nestjs/locks`          | 0.0.6   | `0bfefc49f97b55526746f207aff646a2d6a02501`                |
| `@nestjs/drizzle`        | 0.0.2   | `9df9a39d89e7c6091d63b1018f3d548997b87881`                |

When reviewing a library migration, check the public exports at that revision.

- `@nestjs/http-client` is the successor to `@nestjs/axios`. Its public surface includes `HttpClientModule`, `HTTP_CLIENT_MODULE_OPTIONS`, `getHttpClientToken`, `HttpClient`, `HttpClientInterceptor`, `HttpClientFactoryOptions`, `HttpClientOptionsFactory`, `HttpResponse`, `HttpClientError`, and `toHttpException`.
- `@nestjs/authentication` exports `AuthenticationModule`, `AUTHENTICATION_MODULE_OPTIONS`, `AuthenticationGuard`, `@Public`, `@Authenticate`, `@CurrentUser`, `@CurrentSession`, `SignInService`, `TokenService`, `PasswordHasher`, `SessionService`, `SessionCookieProvider`, `MfaService`, `OidcService`, `MagicLinkService`, `EmailVerificationService`, `ApiKeyProvider`, `JwtBearerProvider`, `AuthenticationRegistry`, and `AuthenticationEvents`.
- `@nestjs/authorization` exports `AuthorizationModule`, `AUTHORIZATION_MODULE_OPTIONS`, `AuthorizationGuard`, `AuthorizationService`, `AuthorizationError`, `AuthorizationEvents`, and decorators.
- `@nestjs/locks` exports `LocksModule`, `LOCKS_MODULE_OPTIONS`, `Locks`, `Lock`, `LocksContext`, `@OnOneInstance`, and `@WithoutOverlapping`.
- `@nestjs/drizzle` exports its module from `dist/index.js`. Verify registration calls in that entrypoint when porting a repository. AponiaJS's Drizzle integration is documented in [Database](../services/database.md).

## Checklist

1. Choose the platform and boot one migrated module. Make a valid request and check its status and response body.
2. Check exported providers and scopes. Verify request isolation where state is request-scoped, and use `durable` only with `Scope.REQUEST`.
3. Migrate request schemas, replies, middleware, and enhancers. Exercise an invalid payload, a refused request, and an unhandled error. Confirm that global enhancers run in the intended order.
4. Migrate opt-in integrations such as OpenAPI, health checks, and the database. Exercise each integration through the ported feature.
5. Check the application's `tsconfig.json` for `experimentalDecorators` and `emitDecoratorMetadata`. Bun reads the configuration for the current working directory. With the wrong decorator mode a decorated route can answer `404`.
6. Run your application's checks and tests. For this framework workspace, run the repository gates below.

```bash
bun run check
bun run test:coverage
bun run test:vite-plus
```

See [@aponiajs/core](../../packages/core/README.md) for the container, [@aponiajs/cli](../../packages/cli/README.md) for project generation, and [Testing an application](./testing.md) for test setup.
