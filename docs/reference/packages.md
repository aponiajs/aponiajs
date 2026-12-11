# Packages

Use this catalog to select the packages an application needs and find their install commands. The workspace contains 44 publishable packages and 1 private facade (`aponiajs`). All 44 publishable packages ship together on npm under the `latest` tag (`1.0.0`). The changelog records unreleased workspace changes. [Changelog](../../CHANGELOG.md)

<a id="on-npm-today"></a>

## Published packages

Use the install column for the package you need. The CLI installs globally. `create-aponia` runs through Bun's project creation command. Check the [runtime adapter guide](../platforms/adapters.md) for any host and WebSocket peers your application needs. The reserved `aponiajs` facade stays private to the workspace.

| Package                     | What it adds                                                                                                            | Install                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `@aponiajs/common`          | Decorators and contracts for modules, routes, dependency injection, and WebSockets                                      | `bun add @aponiajs/common`                            |
| `@aponiajs/compiler`        | Build-time compiler: dynamic-module DI plans and the generated-invoker contract                                         | `bun add @aponiajs/compiler`                          |
| `@aponiajs/lifetimes`       | Scoped lifetimes, borrow views, typestate, and linear consumption                                                       | `bun add @aponiajs/lifetimes`                         |
| `@aponiajs/client`          | Eden-style typed client from the generated route map, identical on Elysia, Hono, and H3                                 | `bun add @aponiajs/client`                            |
| `@aponiajs/core`            | Module graph, provider visibility, container, and dependency scopes                                                     | `bun add @aponiajs/core`                              |
| `@aponiajs/platform-elysia` | Default HTTP platform with Elysia routes, plugins, and WebSockets                                                       | `bun add @aponiajs/platform-elysia elysia@2.0.0-rc.4` |
| `@aponiajs/platform-h3`     | HTTP and WebSocket support on H3                                                                                        | `bun add @aponiajs/platform-h3`                       |
| `@aponiajs/platform-hono`   | HTTP and WebSocket support on Hono                                                                                      | `bun add @aponiajs/platform-hono`                     |
| `@aponiajs/platform-node`   | HTTP and WebSocket support on a native Node `http` server                                                               | `bun add @aponiajs/platform-node`                     |
| `@aponiajs/platform-deno`   | HTTP and WebSocket support on a native `Deno.serve` listener                                                            | `bun add @aponiajs/platform-deno`                     |
| `@aponiajs/cli`             | Project and resource generation, library checks, and MCP feature generation                                             | `bun add --global @aponiajs/cli`                      |
| `@aponiajs/schematics`      | Nest-shaped schematic collection used by the CLI                                                                        | `bun add @aponiajs/schematics`                        |
| `create-aponia`             | Project creation through Bun                                                                                            | `bun create aponia <name>`                            |
| `@aponiajs/testing`         | Application test boot and provider overrides                                                                            | `bun add --dev @aponiajs/testing`                     |
| `@aponiajs/devtools`        | Opt-in inspection served by the running application                                                                     | `bun add @aponiajs/devtools`                          |
| `@aponiajs/auth`            | JSON Web Token (JWT) authentication, OpenID Connect (OIDC), refresh rotation, revocation, and role-based access control | `bun add @aponiajs/auth`                              |
| `@aponiajs/cache`           | Bounded cache with expiration and a replaceable store                                                                   | `bun add @aponiajs/cache`                             |
| `@aponiajs/compression`     | Brotli and gzip compression for HTTP responses                                                                          | `bun add @aponiajs/compression`                       |
| `@aponiajs/config`          | `.env` loading, named configuration, and validation                                                                     | `bun add @aponiajs/config`                            |
| `@aponiajs/cors`            | Cross-origin resource sharing policy from validated configuration                                                       | `bun add @aponiajs/cors`                              |
| `@aponiajs/cqrs`            | `CommandBus`, `QueryBus`, `EventBus`, `@Saga`, and `AggregateRoot`                                                      | `bun add @aponiajs/cqrs`                              |
| `@aponiajs/cron`            | Scheduled jobs declared in a module                                                                                     | `bun add @aponiajs/cron`                              |
| `@aponiajs/database`        | Drizzle transactions, repositories, and SQL migrations                                                                  | `bun add @aponiajs/database`                          |
| `@aponiajs/events`          | Typed in-process events with ordered handlers                                                                           | `bun add @aponiajs/events`                            |
| `@aponiajs/graphql`         | GraphQL endpoint using an application-owned schema                                                                      | `bun add @aponiajs/graphql`                           |
| `@aponiajs/http`            | Outbound HTTP with server-side request forgery (SSRF) protection, a circuit breaker, and concurrency limits             | `bun add @aponiajs/http`                              |
| `@aponiajs/idempotency`     | `Idempotency-Key` deduplication, conflict detection, and response replay                                                | `bun add @aponiajs/idempotency`                       |
| `@aponiajs/mapped-types`    | `PartialType`, `PickType`, `OmitType`, and `IntersectionType`                                                           | `bun add @aponiajs/mapped-types`                      |
| `@aponiajs/mcp`             | Model Context Protocol (MCP) endpoint                                                                                   | `bun add @aponiajs/mcp`                               |
| `@aponiajs/metrics`         | Prometheus metrics with HTTP histograms and runtime gauges                                                              | `bun add @aponiajs/metrics`                           |
| `@aponiajs/microservices`   | Message patterns and nine transport adapters                                                                            | `bun add @aponiajs/microservices`                     |
| `@aponiajs/nitro`           | Delivery of requests from Nitro to a booted application                                                                 | `bun add @aponiajs/nitro`                             |
| `@aponiajs/cloudflare`      | Cloudflare Workers fetch delivery with WebSocket gateways in Durable Objects                                            | `bun add @aponiajs/cloudflare`                        |
| `@aponiajs/openapi`         | OpenAPI document generated from the application's compiled routes                                                       | `bun add @aponiajs/openapi`                           |
| `@aponiajs/opentelemetry`   | Server spans and W3C `traceparent` propagation                                                                          | `bun add @aponiajs/opentelemetry`                     |
| `@aponiajs/queue`           | In-process jobs, retries, dead letters, and a transactional outbox                                                      | `bun add @aponiajs/queue`                             |
| `@aponiajs/rate-limit`      | Fixed-window request limits with a guard and replaceable store                                                          | `bun add @aponiajs/rate-limit`                        |
| `@aponiajs/redis`           | Redis client and shared stores for cache, auth, rate limits, sessions, idempotency, and cron locks                      | `bun add @aponiajs/redis`                             |
| `@aponiajs/security`        | Security headers and signed cross-site request forgery (CSRF) protection                                                | `bun add @aponiajs/security`                          |
| `@aponiajs/serve-static`    | Static files and single-page application fallback via `ServeStaticModule`                                               | `bun add @aponiajs/serve-static`                      |
| `@aponiajs/serverless`      | Delivery adapters for Web Fetch, AWS Lambda, Azure Functions, and Google Cloud Functions                                | `bun add @aponiajs/serverless`                        |
| `@aponiajs/session`         | Signed session identifiers and a replaceable store                                                                      | `bun add @aponiajs/session`                           |
| `@aponiajs/terminus`        | `TerminusModule`, `HealthCheckService`, and health indicators                                                           | `bun add @aponiajs/terminus`                          |
| `@aponiajs/view`            | Blade templates with components, slots, and shared data                                                                 | `bun add @aponiajs/view`                              |

## Plugin registrations

Every package that registers a module states its registration shape here, so a
reader can tell at a glance which registrations accept asynchronous options and
which close their resources. The registration standard is P1–P8 in
[Authoring a plugin package](../tooling/plugin-packages.md): `forRoot` is the
canonical synchronous registration, `forRootAsync` accepts the `useFactory`,
`useClass`, and `useExisting` arms through `moduleOptionsProviders`, and a
package that omits `forRootAsync` states its P2 exception beside the table.
`isGlobal` is the default the registration applies when the caller passes
nothing; `—` means the module takes no `isGlobal` option. `Teardown` names the
lifecycle hook that closes the package's resources, or `none` when the package
holds nothing closable.

| Package                   | `forRoot`                    | `forRootAsync`       | `isGlobal` default | Teardown                                              | Notes                                                                                                                                |
| ------------------------- | ---------------------------- | -------------------- | ------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| @aponiajs/auth            | Yes                          | No                   | Global             | None                                                  | `registerAsync` throws `INVALID_AUTH_OPTIONS`: the provider list depends on the options arm, so a factory result cannot decide it.   |
| @aponiajs/cache           | Yes                          | Yes                  | Module-scoped      | None                                                  |                                                                                                                                      |
| @aponiajs/compression     | Yes                          | Yes                  | —                  | None                                                  |                                                                                                                                      |
| @aponiajs/config          | Yes                          | Yes                  | Module-scoped      | None                                                  |                                                                                                                                      |
| @aponiajs/core            | Yes (`RequestContextModule`) | No                   | —                  | None                                                  | Trivial options; the registration is memoized per header.                                                                            |
| @aponiajs/cors            | Yes                          | No                   | —                  | None                                                  | P2-exempt: registers a `ConfigurationToken`, which the container resolves and validates.                                             |
| @aponiajs/cqrs            | Yes                          | No                   | Global             | `onModuleDestroy` (EventBus)                          | Optionless: `forRoot` takes only `{ isGlobal }`.                                                                                     |
| @aponiajs/cron            | Yes                          | No                   | Global             | `beforeApplicationShutdown` + `onApplicationShutdown` | `registerAsync` is refused: the module provides the configuration token it schedules.                                                |
| @aponiajs/database        | Yes                          | Yes                  | Module-scoped      | None                                                  |                                                                                                                                      |
| @aponiajs/devtools        | Yes                          | No                   | —                  | None                                                  | Open gap: no documented reason for the missing `forRootAsync`.                                                                       |
| @aponiajs/events          | Yes                          | No                   | Global             | None                                                  | Optionless: `forRoot()` takes no options.                                                                                            |
| @aponiajs/graphql         | Yes                          | No                   | —                  | None                                                  | P2-exempt: registers a `ConfigurationToken`; `forRoot` itself already accepts `inject` + `useFactory`.                               |
| @aponiajs/http            | Yes                          | Yes                  | Module-scoped      | None                                                  |                                                                                                                                      |
| @aponiajs/idempotency     | Yes                          | Yes                  | Module-scoped      | None                                                  |                                                                                                                                      |
| @aponiajs/mcp             | Yes                          | Yes                  | —                  | None                                                  |                                                                                                                                      |
| @aponiajs/metrics         | Yes                          | Yes                  | Global             | None                                                  |                                                                                                                                      |
| @aponiajs/microservices   | Yes                          | Yes                  | Module-scoped      | `onModuleDestroy` (clients module)                    |                                                                                                                                      |
| @aponiajs/openapi         | Yes                          | No                   | —                  | None                                                  | P2-exempt: registers a `ConfigurationToken`, which the container resolves and validates.                                             |
| @aponiajs/opentelemetry   | Yes                          | Yes                  | Global             | None                                                  |                                                                                                                                      |
| @aponiajs/queue           | Yes                          | Yes                  | Module-scoped      | `onModuleDestroy` (QueueService)                      |                                                                                                                                      |
| @aponiajs/rate-limit      | Yes                          | Yes                  | Module-scoped      | None                                                  |                                                                                                                                      |
| @aponiajs/redis           | Yes                          | Yes                  | Global             | `onModuleDestroy` (RedisService)                      |                                                                                                                                      |
| @aponiajs/security        | Yes                          | Yes                  | —                  | None                                                  |                                                                                                                                      |
| @aponiajs/serve-static    | Yes                          | Yes                  | —                  | None                                                  |                                                                                                                                      |
| @aponiajs/session         | Yes                          | Yes                  | —                  | None                                                  |                                                                                                                                      |
| @aponiajs/terminus        | Yes                          | Yes                  | —                  | None                                                  |                                                                                                                                      |
| @aponiajs/view            | Yes                          | Yes                  | Global             | None                                                  |                                                                                                                                      |
| @aponiajs/platform-elysia | Yes (`PluginModule`)         | Yes (`PluginModule`) | —                  | None                                                  | Native plugins register through `PluginModule.forRoot` / `forRootAsync` and `wrapElysiaPlugin`, which returns a full `AponiaPlugin`. |
| @aponiajs/common          | —                            | —                    | —                  | —                                                     | Contracts only; no module registration.                                                                                              |
| @aponiajs/compiler        | —                            | —                    | —                  | —                                                     | Build-time compiler only; no module registration.                                                                                    |
| @aponiajs/lifetimes       | —                            | —                    | —                  | —                                                     | Lifetimes only; no module registration.                                                                                              |
| @aponiajs/client          | —                            | —                    | —                  | None                                                  | Typed client only; no module registration.                                                                                           |
| @aponiajs/platform-h3     | —                            | —                    | —                  | —                                                     | Host binding only; no module registration.                                                                                           |
| @aponiajs/platform-hono   | —                            | —                    | —                  | —                                                     | Host binding only; no module registration.                                                                                           |
| @aponiajs/platform-node   | —                            | —                    | —                  | —                                                     | Host binding only; no module registration.                                                                                           |
| @aponiajs/platform-deno   | —                            | —                    | —                  | —                                                     | Host binding only; no module registration.                                                                                           |
| @aponiajs/cli             | —                            | —                    | —                  | —                                                     | Generator only; the one `forRoot` hit in its sources is a template string.                                                           |
| @aponiajs/schematics      | —                            | —                    | —                  | —                                                     | Schematic collection; no module registration.                                                                                        |
| create-aponia             | —                            | —                    | —                  | —                                                     | Project entrypoint; no module registration.                                                                                          |
| @aponiajs/mapped-types    | —                            | —                    | —                  | —                                                     | Type helpers; no module registration.                                                                                                |
| @aponiajs/nitro           | —                            | —                    | —                  | —                                                     | Delivery adapter; no module registration.                                                                                            |
| @aponiajs/serverless      | —                            | —                    | —                  | —                                                     | Delivery adapters; no module registration.                                                                                           |
| @aponiajs/cloudflare      | —                            | —                    | —                  | —                                                     | Delivery adapter; no module registration.                                                                                            |
| @aponiajs/testing         | —                            | —                    | —                  | —                                                     | Test kit; no module registration.                                                                                                    |
| aponiajs                  | —                            | —                    | —                  | —                                                     | Private facade; no module registration.                                                                                              |

The one open gap is `@aponiajs/devtools`: it has no `forRootAsync` and no
documented reason for the absence. Every other omission above carries its P2
exception in the table. Teardown hooks exist only in the five packages that
hold a closable resource today; a package that gains one must add its hook in
the same change and record it here.

## Application packages

For a decorated HTTP application on Elysia, use `@aponiajs/common` for its decorators and `@aponiajs/platform-elysia` to boot it. Install the exact Elysia peer in your application.

```bash
bun add @aponiajs/common @aponiajs/platform-elysia
bun add --exact elysia@2.0.0-rc.4
```

Enable `experimentalDecorators` and `emitDecoratorMetadata` in the project's `tsconfig.json`. Save the example as `main.ts`. `@Module()` registers the controller, and `AponiaFactory.create` mounts its `@Get()` handler at `/`. [Install and generate](../learn/02-install-and-generate.md) · [Elysia compatibility](../platforms/elysia-compatibility.md)

```ts
import { Controller, Get, Module } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";

@Controller()
class AppController {
  @Get()
  hello(): string {
    return "Hello, AponiaJS!";
  }
}

@Module({ controllers: [AppController] })
class AppModule {}

async function bootstrap(): Promise<void> {
  const application = await AponiaFactory.create(AppModule);
  await application.listen(3000);
}

await bootstrap();
```

Start it with `bun run main.ts` and open `http://localhost:3000/`. `GET /` returns `200` with the body `Hello, AponiaJS!`. For the other hosts and their peer dependencies, see [Runtime adapters](../platforms/adapters.md).

### `@aponiajs/common`

Import the framework's platform-neutral authoring contracts from `@aponiajs/common`. The package provides `@Module()`, `@Controller()`, `@Injectable()`, `@Inject()`, `@Validation()`, HTTP method and WebSocket decorators, plus descriptor and provider helpers. It also defines explicit injection tokens and the shared logging contract. [Package README](../../packages/common/README.md) · [npm](https://www.npmjs.com/package/@aponiajs/common)

### `@aponiajs/core`

The core compiles module imports and exports, then resolves providers in the correct scope. The Elysia adapter brings it into an HTTP application as a dependency. Install it directly to work with the container or author a framework adapter. [Package README](../../packages/core/README.md) · [npm](https://www.npmjs.com/package/@aponiajs/core)

### `@aponiajs/cache`

Use a bounded cache for reusable application data with a time to live (TTL) and a prefixed key space. At capacity, the default memory store evicts the oldest insertion. It lives in one process. Use a shared store for cross-instance cache entries and the dedicated session or queue packages for those workloads. [Package README](../../packages/cache/README.md)

### `@aponiajs/compiler`

Use the build-time compiler to read a dynamic module registration as its DI plan and to check a generated invoker module against its contract. `buildDynamicModuleDiPlan` lowers a `forRoot` / `forRootAsync` registration to the providers `moduleOptionsProviders` contributes, with async `imports` lowered to module classes or nested plans. `checkGeneratedInvokerContract` proves the frozen stage order a generated module states and that no invoker reads `Reflect.getMetadata`. The package has no runtime dependency. [Package README](../../packages/compiler/README.md)

### `@aponiajs/lifetimes`

Use lifetimes and explicit state transitions to constrain runtime use of shared resources. The package provides revocable scopes, deep readonly and exclusive borrow views, a first-in, first-out async reader-writer lock, immutable typestate machines, and linear consumption. `scope.guard` binds methods and getters to their target so that class instances with `#private` fields work during the lifetime. Access after revocation throws `STALE_LIFETIME`. Runtime borrow views cover plain objects and arrays. Readonly protection for `Map`, `Set`, `Date`, and class instances is type-level only. This is the former `@aponiajs/compiler` runtime, renamed in 2.0.0-alpha.0 (D-13). [Package README](../../packages/lifetimes/README.md) · [Safety invariants](../build/invariants.md)

### `@aponiajs/client`

Call an application's routes from a typed client that works identically on Elysia, Hono, and H3. `createClient` reads the route map `aponia build` writes to `src/routes.generated.ts`, so a wrong method, path, or parameter is a TypeScript error on every platform, with no `@elysia/eden` dependency. Passing the booted application refuses a stale map at boot with `StaleRouteMapError` instead of answering with a 404. The client is a leaf: it depends only on `@aponiajs/common`, and no framework package imports it. [Package README](../../packages/client/README.md) · [Client how-to](../services/client.md) · [Platform parity](../platforms/platform-parity.md)

### `@aponiajs/compression`

Compress responses above a configured size threshold. The policy negotiates Brotli or gzip through `Accept-Encoding`, skips ineligible responses, and sets `Vary: Accept-Encoding`. [Package README](../../packages/compression/README.md)

### `@aponiajs/events`

Publish typed events to handlers in the same process. Handlers run in order and can be awaited. Use `@OnEvent()` to declare a listener. For delivery that must survive a restart, use a durable queue or outbox. [Package README](../../packages/events/README.md) · [Jobs and outbox](../services/queues.md)

### `@aponiajs/rate-limit`

Limit requests per fixed window with a route guard. Routes can override the limit, window, or key. The built-in key uses the route identity. Derive a client key only from a source your deployment trusts, such as a trusted proxy. The bounded store is replaceable and the guard reports the limit through `RateLimit-*` headers. [Package README](../../packages/rate-limit/README.md)

### `@aponiajs/http`

Use this client when outbound requests need destination checks and response validation. The client blocks private, loopback, link-local, and metadata addresses by default. It rechecks redirects, bounds response sizes and request time, and supports idempotent retries and Standard Schema response validation. [Package README](../../packages/http/README.md) · [Threat model](./threat-model.md)

### `@aponiajs/platform-elysia`

Boot decorated modules on Elysia for HTTP routes, WebSocket gateways, and application lifecycle management. The adapter also mounts native Elysia plugins. For native tooling and Eden Treaty, `AponiaFactory.createNative` exposes the Elysia type inferred from a statically composed module. Install the Elysia peer in the application. [Package README](../../packages/platform-elysia/README.md) · [Eden Treaty](../platforms/eden-treaty.md) · [WebSockets](../platforms/websockets.md) · [npm](https://www.npmjs.com/package/@aponiajs/platform-elysia)

### `@aponiajs/cron`

Declare jobs in a module and validate their configuration before scheduling them through the bundled Croner dependency. The same registration works across platforms. By default, each process runs its own schedules. Supply a shared `lockStore` to coordinate scheduled runs across instances. Use a queue or persistent store for workloads that require retries or persistence. [Package README](../../packages/cron/README.md) · [Croner](https://github.com/hexagon/croner) · [Authoring a plugin package](../tooling/plugin-packages.md)

### `@aponiajs/cors`

Register a cross-origin policy when the application must respond to browser preflight requests. A platform-neutral `HttpPolicy` applies the same validated configuration across platforms. The config takes data values for origins. Use the raw plugin when your origin policy needs a `RegExp` or a function. [Package README](../../packages/cors/README.md) · [Authoring a plugin package](../tooling/plugin-packages.md)

### `@aponiajs/graphql`

Mount GraphQL Yoga at a validated path through a platform-neutral `HttpPolicy`. Supply `typeDefs` and `resolvers` or a prebuilt `GraphQLSchema`. An injected schema factory gives resolvers access to providers. Set the path once and the module applies it to both the Aponia policy and Yoga's `graphqlEndpoint`. A request to the old default path will receive `404` if no route remains there. Guards, interceptors, and exception filters declared in the registration run on the endpoint; global `APP_*` registrations do not. Introspection and GraphiQL are enabled unless the application is running in production, where both are disabled. [Package README](../../packages/graphql/README.md) · [Authoring a plugin package](../tooling/plugin-packages.md)

### `@aponiajs/testing`

Use `createTestApplication` with your existing test runner to boot real application routes and replace providers for one test application. `overrideProvider` changes a descriptor in the compiled graph. An override for a token absent from the graph fails during the build with `MISSING_PROVIDER`. Use `application.handle(new Request(...))` for HTTP assertions without a listener. Bind a port when a WebSocket test requires a real connection, and tear down the application when the test ends. [Package README](../../packages/testing/README.md) · [Testing applications](../build/testing.md)

### `@aponiajs/openapi`

Publish an OpenAPI description of your compiled routes. The module validates `title`, `version`, and `description` and serves the document with a controller on the application's route table. The same registration works on Elysia, Hono, and H3. A compact HTML index accompanies the JSON document. Request validation remains with the route pipeline. Use separate tooling to generate clients or add an interactive API console. [Package README](../../packages/openapi/README.md) · [OpenAPI](../services/openapi.md)

### `@aponiajs/devtools`

Opt in to inspect the running application's module graph, route stages, logs, captured requests and responses, and build decisions about route invokers. Devtools mounts its API under `/__devtools` on the application's existing address. The application controls registration. To drive that decision from the environment, read the setting through the application's own `provideConfiguration`. [Package README](../../packages/devtools/README.md) · [Devtools guide](../services/devtools.md) · [npm](https://www.npmjs.com/package/@aponiajs/devtools)

### `@aponiajs/mcp`

Register provider methods as tools, resources, or prompts for a Model Context Protocol client. `McpModule` serves them through the official `@modelcontextprotocol/server` software development kit (SDK). The module validates transport settings, checks incoming HTTP requests, and handles transport cleanup. The HTTP transport builds a fresh SDK server for each request. [Package README](../../packages/mcp/README.md) · [MCP guide](../services/mcp.md)

### `@aponiajs/security`

Apply conservative response headers and opt in to signed double-submit protection for cookie-based routes. The application's client reads the CSRF cookie and sends the signed token back in the configured header on unsafe requests. [Package README](../../packages/security/README.md)

### `@aponiajs/session`

Use a request-scoped `SessionService` for session data. The browser receives an `HttpOnly` cookie containing a signed session identifier. Session data stays in the bounded, replaceable store. [Package README](../../packages/session/README.md)

### `@aponiajs/auth`

Verify bearer tokens with a local JWT secret or an OIDC issuer. The package provides role and permission guards, a request-scoped current user, refresh-token rotation, access-token revocation, and Bun-native password hashing. Applications own the authentication routes. The default refresh and revocation stores are bounded and process-local. [Package README](../../packages/auth/README.md) · [Authentication guide](../services/auth.md)

### `@aponiajs/queue`

Run in-process jobs with idempotent enqueue, bounded retries with exponential backoff, and a dead-letter queue. The transactional outbox records messages for delivery after commit. The default stores are process-local. `SqliteOutboxStore` is the bundled durable outbox store. Run one queue consumer per backlog. Supply a broker and relay when work must cross processes. [Package README](../../packages/queue/README.md) · [Jobs and outbox guide](../services/queues.md)

### `@aponiajs/database`

Pass in a Drizzle database to use a transaction boundary, a typed repository for one table, and ordered SQL migrations applied during initialization. The application chooses the dialect and creates its connection pool. [Package README](../../packages/database/README.md) · [Database guide](../services/database.md)

### `@aponiajs/microservices`

Use `@MessagePattern()` for request and reply or `@EventPattern()` for events. The application starts its configured transports after the module graph initializes. The package uses Concise Binary Object Representation (CBOR) v1 envelopes and provides an in-memory reference transport. Optional adapters cover NATS, MQTT, RabbitMQ, Kafka, Redis Streams, SQS, Pub/Sub, Service Bus, and gRPC. Install the peer SDK for the transport the service uses. [Package README](../../packages/microservices/README.md) · [Microservices guide](../services/microservices.md)

### `@aponiajs/view`

Render HTML through Laravel-style Blade templates. The renderer supports layouts, sections, includes, components, slots, prop binding, shared view data, and dot-notation lookup. [Package README](../../packages/view/README.md)

### `@aponiajs/serverless`

Deliver requests to a booted application on function or edge runtimes. `toFetchHandler` exposes a Web Fetch handler. `createLambdaHandler` translates both AWS API Gateway proxy payload versions, including headers, cookies, query strings, and base64 bodies. `toVercelHandler` and `toNetlifyHandler` are the same fetch delivery under the host each Edge Function expects. `createAzureFunctionsHandler` serves Azure Functions (Node.js v4 HTTP trigger) and `createGcpFunctionHandler` serves Google Cloud Functions (1st gen and 2nd gen). [Package README](../../packages/serverless/README.md) · [Deployment guide](../operations/deployment.md)

### `@aponiajs/nitro`

Forward requests from an existing Nitro server to `application.handle`. The booted application still owns the container, routes, guards, validation, and filters. Support for Nitro 3 release candidates is experimental. New applications on Nitro can boot directly on `@aponiajs/platform-h3`. [Adapters guide](../platforms/adapters.md) · [Deployment guide](../operations/deployment.md)

### `@aponiajs/cloudflare`

Deliver requests to a booted application as a Cloudflare Worker. `defineCloudflareWorker` returns the Worker's `{ fetch }` entrypoint and threads `env` and `ctx.waitUntil` into each request. WebSocket gateways live in Durable Objects through `createAponiaDurableObject`, one class per gateway path; an upgrade that reaches the fetch handler answers `426`. [Package README](../../packages/cloudflare/README.md) · [Adapters guide](../platforms/adapters.md) · [Deployment guide](../operations/deployment.md)

### `@aponiajs/schematics`

The collection named in `aponia-cli.json` publishes `collection.json` and one `schema.json` and plain-function factory per schematic. The package records the pinned `@nestjs/schematics` template source in `PROVENANCE.md`. The CLI resolves the collection for `--collection` and `aponia add`. Its built-in generator renders AponiaJS sources. [Package README](../../packages/schematics/README.md) · [CLI guide](../tooling/cli.md) · [Provenance](../../packages/schematics/PROVENANCE.md)

## Project creation and CLI

Install the CLI globally to use `aponia` for project creation and later commands. These commands create a project named `my-api` and print the installed CLI version.

```bash
bun add --global @aponiajs/cli
aponia new my-api
aponia --version
```

`bun create aponia my-api` invokes the same project generator through the separate `create-aponia` package. [CLI guide](../tooling/cli.md) · [`@aponiajs/cli` on npm](https://www.npmjs.com/package/@aponiajs/cli) · [`create-aponia` on npm](https://www.npmjs.com/package/create-aponia)

## Synchronized versions

Use matching AponiaJS package versions within one application. The repository assigns one [semantic version](https://semver.org) to all workspaces and publishes the public packages together. The release workflow derives the npm tag from the version. [Releasing npm packages](../operations/releasing.md)

Run `bun test scripts/docs-claims.spec.ts scripts/published-packages.spec.ts scripts/documentation.spec.ts` from the repository root to check the install catalog against the workspace manifests. See [Feature status](./feature-status.md) for implementation coverage and [API reference](./api.md) for exports.
