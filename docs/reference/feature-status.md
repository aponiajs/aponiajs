# Feature Status

Use this page to check whether a package has a complete implementation and which deployment capabilities you must supply. For publication status and install commands, see the [package catalog](./packages.md).

A package is **Complete** when it has a public interface, Bun tests, documentation, and a release manifest. Framework runtime packages also have Vite+ conformance tests. Bun tooling tests cover the CLI, the schematic collection, and the `create-aponia` entrypoint. For production, provision and operate the Redis instances, databases, and brokers your application uses.

`@aponiajs/nitro` is a complete delivery adapter for an existing application. It forwards the runtime request to `application.handle` and leaves routing to the booted platform. For new applications on Nitro, boot directly on `@aponiajs/platform-h3`. See [Runtime adapters](../platforms/adapters.md) and [Deployment](../operations/deployment.md).

| Package                     | Status   | Evidence                                                                                                                                  |
| --------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `@aponiajs/common`          | Complete | Decorators, descriptors, injection tokens, errors, and WebSocket contracts                                                                |
| `@aponiajs/compiler`        | Complete | Build-time compiler: dynamic-module DI plans and the generated-invoker contract                                                           |
| `@aponiajs/lifetimes`       | Complete | Scoped lifetimes, borrow views, typestate machines, and linear consumption                                                                |
| `@aponiajs/client`          | Complete | Eden-style typed client from the generated route map, identical on Elysia, Hono, and H3                                                   |
| `@aponiajs/core`            | Complete | Module graph compilation, provider visibility, and dependency injection scopes                                                            |
| `@aponiajs/platform-elysia` | Complete | Elysia routes, validation, enhancers, gateways, and versioning                                                                            |
| `@aponiajs/platform-h3`     | Complete | H3 host backed by the shared framework kernel                                                                                             |
| `@aponiajs/platform-hono`   | Complete | Hono host backed by the shared framework kernel                                                                                           |
| `@aponiajs/platform-node`   | Complete | Node http host backed by the shared framework kernel                                                                                      |
| `@aponiajs/platform-deno`   | Complete | Deno serve host backed by the shared framework kernel                                                                                     |
| `@aponiajs/cli`             | Complete | Project and resource generation, library checks, and MCP feature generation                                                               |
| `@aponiajs/schematics`      | Complete | Nest-shaped collection, per-schematic schemas and factories, and copied templates                                                         |
| `create-aponia`             | Complete | Project creation through the `bun create aponia` entrypoint                                                                               |
| `@aponiajs/testing`         | Complete | Application test boots, provider overrides, and teardown                                                                                  |
| `@aponiajs/devtools`        | Complete | Opt-in inspection of routes, requests, and diagnostics                                                                                    |
| `@aponiajs/openapi`         | Complete | OpenAPI document mounted by registration with validated metadata                                                                          |
| `@aponiajs/cors`            | Complete | Cross-origin request policy built from validated configuration                                                                            |
| `@aponiajs/cron`            | Complete | Registered scheduler with validated job definitions                                                                                       |
| `@aponiajs/graphql`         | Complete | GraphQL endpoint with a schema built by an injected factory; introspection and GraphiQL off in production, declared guard chain enforced  |
| `@aponiajs/mcp`             | Complete | HTTP and standard input/output transports backed by the official SDK, request checks, and transport cleanup                               |
| `@aponiajs/cache`           | Complete | Bounded cache, expiration, and a replaceable store                                                                                        |
| `@aponiajs/events`          | Complete | Typed events and listeners within one process                                                                                             |
| `@aponiajs/http`            | Complete | Outbound request destination checks and response validation                                                                               |
| `@aponiajs/rate-limit`      | Complete | Fixed-window guard with a replaceable counter store                                                                                       |
| `@aponiajs/security`        | Complete | Security headers, Content Security Policy nonces, and cross-site request forgery protection                                               |
| `@aponiajs/session`         | Complete | Signed session identifiers and a replaceable session store                                                                                |
| `@aponiajs/auth`            | Complete | JSON Web Tokens, OpenID Connect, refresh rotation, and revocation with in-memory stores in tests                                          |
| `@aponiajs/queue`           | Complete | Jobs, retries, dead letters, a transactional outbox, and a durable store contract                                                         |
| `@aponiajs/database`        | Complete | Drizzle integration, repositories, and migrations with SQLite and live PostgreSQL test lanes                                              |
| `@aponiajs/compression`     | Complete | Response encoding negotiation for Brotli and gzip                                                                                         |
| `@aponiajs/microservices`   | Complete | Message patterns, a Concise Binary Object Representation (CBOR) client and server, nine transport adapters, and six live transport checks |
| `@aponiajs/view`            | Complete | Blade layouts, components, props, slots, and shared template data                                                                         |
| `@aponiajs/serverless`      | Complete | Delivery adapters for Web Fetch, AWS Lambda, Azure Functions, Google Cloud Functions, and Vercel/Netlify Edge                             |
| `@aponiajs/nitro`           | Complete | Request forwarding for Nitro 3 release candidates                                                                                         |
| `@aponiajs/cloudflare`      | Complete | Workers fetch delivery with WebSocket gateways in Durable Objects                                                                         |
| `@aponiajs/config`          | Complete | `.env` loading, variable expansion, named configuration with `registerAs`, and schema validation                                          |
| `@aponiajs/cqrs`            | Complete | `CommandBus`, `QueryBus`, `EventBus`, `@Saga`, and `AggregateRoot`                                                                        |
| `@aponiajs/mapped-types`    | Complete | Data transfer object composition with `PartialType`, `PickType`, `OmitType`, and `IntersectionType`                                       |
| `@aponiajs/serve-static`    | Complete | Static files and single-page application fallback through `ServeStaticModule`                                                             |
| `@aponiajs/terminus`        | Complete | `TerminusModule`, `HealthCheckService`, and HTTP, memory, and disk health indicators                                                      |
| `@aponiajs/metrics`         | Complete | Prometheus exposition, HTTP latency histograms, and runtime gauges without a Prometheus client dependency                                 |
| `@aponiajs/opentelemetry`   | Complete | Server spans and W3C `traceparent` propagation through `@opentelemetry/api`                                                               |
| `@aponiajs/idempotency`     | Complete | `Idempotency-Key` deduplication, `409` on conflicts, and response replay                                                                  |
| `@aponiajs/redis`           | Complete | Shared Redis stores for cache, rate limits, sessions, authentication, idempotency, and cron locks                                         |

## Known gaps

- **Distributed queue brokers.** Messaging transports are optional. The operator provisions topics, queues, and subscriptions. `SqliteOutboxStore` persists outbox entries, and the application provides the relay when those entries must reach a broker. [Microservices](../services/microservices.md) · [Jobs and outbox](../services/queues.md)
- **Shared stores.** Built-in stores are process-local. Register `@aponiajs/redis` stores to share revocations, refresh tokens, sessions, rate limits, cache, idempotency state, or cron locks across replicas. [Redis package guide](../../packages/redis/AGENTS.md)
- **MVC adapters.** The HTTP platforms are Elysia, Hono, H3, Node, and Deno. Express and Fastify applications need a migration to one of those platforms. [Runtime adapters](../platforms/adapters.md)
- **WebSocket transport.** Each platform owns its upgrade path. Elysia uses its native WebSocket support, Hono uses `hono/bun`, H3 uses `crossws`, Node uses the `ws` peer, and Deno uses `Deno.upgradeWebSocket`. `@aponiajs/platform-node` also exports the standalone `NodeWebSocketRuntime`, which serves gateways on a bare Node `http` server and refuses a disallowed handshake before the socket opens. The gateway protocol has no Socket.IO namespaces, adapter-managed rooms, or acknowledgement callbacks. [WebSockets](../platforms/websockets.md)
- **Model Context Protocol revisions.** By default, the official server SDK negotiates legacy `initialize` handshakes from `2024-11-05` through `2025-11-25` and answers `server/discover` for modern clients. AponiaJS tests the `2025-06-18` handshake. Full `2026-07-28` multi-round-trip and cache-hint support is outside the documented framework contract. [Model Context Protocol](../services/mcp.md)
- **Strict code generation.** Set `strictCodegen: true` in any factory options to fail bootstrap with `UNSAFE_CODE_GENERATION` when a compiled route has no generated invoker. Elysia consumes the artifact through its own route compiler; Hono, H3, Node, and Deno run the single-pass pipeline with a generated binding as the handler stage when `singlePassPipeline: true`. `allowDecoratedFallback: true` falls back to the decorated lowering for an uncovered route instead of failing, logging one line naming the route. The default stays `false`; flipping it to `true` is [open] for the v2.0.0 cut. [CLI reference](../tooling/cli.md)

Run `bun test scripts/feature-status.spec.ts scripts/docs-claims.spec.ts` to verify the package coverage and required status entries. See the [API reference](./api.md) for public package exports.
