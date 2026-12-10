# Platform Parity

Check the contracts your application relies on before switching between
`@aponiajs/platform-elysia`, `@aponiajs/platform-hono`,
`@aponiajs/platform-h3`, `@aponiajs/platform-node`, and
`@aponiajs/platform-deno`. Each platform mounts routes on its native runtime and
uses the shared module graph, request contracts, and lifecycle. See [HTTP
platforms and delivery adapters](./adapters.md) for the host and dependency
boundaries.

## The capability contract

A feature package declares the capabilities it needs. The same registration can
run on Elysia, Hono, H3, Node, or Deno. Nitro, Web Fetch, AWS Lambda, Cloudflare
Workers, and Vercel/Netlify Edge deliver requests to
an application already booted on a platform. Feature packages use the artifacts
below and leave native integration to the host. Contributor rules prohibit
platform-name branches, runtime-specific `adapters/` directories, and platform
allowlists in feature packages.

| Artifact                  | Registration                                 | Where it runs                          |
| ------------------------- | -------------------------------------------- | -------------------------------------- |
| Providers and controllers | `providers` and `controllers`                | Shared module graph                    |
| `HttpPolicy`              | `provideHttpPolicy` or `provideHttpPolicies` | Request and response boundary          |
| `RequestLifecycleHook`    | `provideRequestLifecycleHook`                | Request dispatch and response handling |
| Capability requirement    | `requirePlatformCapabilities`                | Bootstrap before mounting              |
| Teardown                  | Provider lifecycle hook                      | Application shutdown                   |

`PlatformCapabilities` contains `http`, `websockets`, `streaming`, `multipart`,
and `backgroundWork`. Serverless is a deployment mode. A missing request-path
capability raises `UNSUPPORTED_PLATFORM_FEATURE` with the package, capability,
and platform. `backgroundWork` describes a deployment constraint for cron and
the queue. Their registrations still boot when it is unavailable.

`PlatformAdapterHost`, `PlatformAdapterEntry`, and `PLATFORM_ADAPTER_HOST` are
internal contracts in `@aponiajs/common` and `@aponiajs/core`. `HttpAdapterHost`
and the platform packages use them to reach the native application. Use the
[plugin package guide](../tooling/plugin-packages.md) to register a feature.

## The same on every platform

| Contract                              | Behavior                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application surface                   | The managed application exposes `handle`, `tryHandle`, `listen`, `getUrl`, `get`, `getHttpAdapter`, `getHttpServer`, and `close`.                                                                                                                                                                                                                                                  |
| Application configuration             | `useGlobalGuards`, `useGlobalInterceptors`, `useGlobalPipes`, `useGlobalFilters`, `enableCors`, `useSecurityHeaders`, `setGlobalPrefix`, `enableVersioning`, `enableShutdownHooks`, `useLogger`, and `flushLogs` share the same surface. Configuration methods record options. `init()` re-runs bootstrap once when needed. Options passed to the factory apply on the first boot. |
| Module graph and dependency injection | One compiler and container implement providers, controllers, imports, exports, cycle checks, and scopes.                                                                                                                                                                                                                                                                           |
| Route lowering                        | Controllers, HTTP method decorators, `@All()`, the global prefix, and `@Version()` produce the same mounted paths.                                                                                                                                                                                                                                                                 |
| Validation                            | Standard Schema and TypeBox validate body, query, params, headers, cookies, and responses. Validation rejection uses `422`. The body depends on the platform.                                                                                                                                                                                                                      |
| Enhancers                             | Guards, interceptors, exception filters, and pipes follow the [documented order](../build/enhancers.md#run-order).                                                                                                                                                                                                                                                                 |
| Middleware                            | `AponiaMiddleware` applies to its configured targets and exclusions before guards run.                                                                                                                                                                                                                                                                                             |
| Responses                             | `@Header`, `@HttpCode`, `@Serialize`, `@Render`, `@Sse`, and `@Deprecated` retain their response contracts.                                                                                                                                                                                                                                                                        |
| Errors                                | `HttpError` produces RFC 9457 `application/problem+json`. Unhandled failures produce `500` Problem Details with stack and cause kept on the server.                                                                                                                                                                                                                                |
| Lifecycle                             | `onModuleInit` precedes `onApplicationBootstrap`. Shutdown runs `beforeApplicationShutdown`, stops the listener, runs `onModuleDestroy` in reverse order, and then runs `onApplicationShutdown`.                                                                                                                                                                                   |
| Version negotiation                   | The `versioning` option builds a table from mounted routes. Header and media-type negotiation rewrite requests to `/vN` before routing.                                                                                                                                                                                                                                            |
| Health probes                         | `{ health: true }` mounts liveness and readiness on the native route table. Readiness returns `503` as soon as `close()` begins. A controller that claims a probe path causes `DUPLICATE_ROUTE`. See [Lifecycle](../build/lifecycle.md).                                                                                                                                           |
| Static assets                         | `staticAssets` uses the same path checks, rejection, and response headers. The runtime opens the file.                                                                                                                                                                                                                                                                             |
| HTTP policies                         | An `HttpPolicy` can answer before routing and can transform the final response. A short-circuit still runs the response phases. See the [response policy options](./adapters.md#response-policies).                                                                                                                                                                                |
| Request hooks                         | `onRequest` can return a `Response` to short-circuit. `wrap` surrounds dispatch with a tracing or timing scope. `onResponse` observes the final response. `onError` observes the failure before route filters and default mapping.                                                                                                                                                 |

## Deliberate differences

The differences here belong to the platform that boots the application. A
delivery adapter forwards requests using its [delivery contract](./adapters.md#delivery-adapters).

| Area                    | Elysia                                                                                                            | Hono and H3                                                                                                                                                                                                      | Node                                                                                                                                                         | Deno                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Native plugins          | Applications can mount Elysia plugins with `PluginModule`, `definePlugin`, or `AponiaApplicationOptions.plugins`. | Feature packages use the neutral registration contracts above.                                                                                                                                                   | Same as Hono and H3.                                                                                                                                         | Same as Hono and H3.                                                                                                                        |
| Context typing          | `HandlerContext` types fields from mounted plugins. Eden Treaty reads inferred route types.                       | `PlatformRouteContext` describes request fields. `@aponiajs/client` types the client from the generated route map on every platform.                                                                             | Same as Hono and H3.                                                                                                                                         | Same as Hono and H3.                                                                                                                        |
| Validation execution    | Elysia runs the validator and produces its own `422` body.                                                        | The shared handler calls `~standard.validate` for Standard Schema and `typebox/value` for TypeBox. A `422` includes `code: "VALIDATION_ERROR"` and an `errors` list.                                             | Same as Hono and H3.                                                                                                                                         | Same as Hono and H3.                                                                                                                        |
| Response serialization  | Elysia supplies its native serializer.                                                                            | Strings become text. Bytes and streams pass through. Other values become JSON.                                                                                                                                   | Same as Hono and H3, except a bare `ReadableStream` return is JSON-encoded by the shared static fast dispatch; wrap the stream in a `Response` to stream it. | Same as Node.                                                                                                                               |
| `@Ip()`                 | Reads from the Elysia server handle.                                                                              | Hono reads from the Bun adapter. H3 uses `getRequestIP`. An unavailable address is `undefined`.                                                                                                                  | Reads the listener socket's `remoteAddress`. A caller-stated `info.ip` wins. An unavailable address is `undefined`.                                          | Reads `info.remoteAddr.hostname` from the `Deno.serve` handler info. A caller-stated `info.ip` wins. An unavailable address is `undefined`. |
| WebSockets              | Uses `application.ws()` and `elysia/websocket`.                                                                   | Hono upgrades through `hono/bun`. H3 uses `crossws` on the H3 application and on the Bun listener.                                                                                                               | Upgrades through the optional `ws` peer. Guards run before the socket opens; see [WebSocket deltas](#websocket-deltas).                                      | Upgrades through `Deno.upgradeWebSocket`. Guards run before the socket opens; see [WebSocket deltas](#websocket-deltas).                    |
| Gateway handler surface | `@ConnectedSocket()` injects the native `ElysiaWS`.                                                               | `client.emit(event, data)` replies to one client. `server.emit(event, data)` broadcasts.                                                                                                                         | Same as Hono and H3.                                                                                                                                         | Same as Hono and H3.                                                                                                                        |
| Listener                | Elysia's native adapter starts the server.                                                                        | `listen()` uses Bun. The packages provide in-process handling on Node.                                                                                                                                           | `listen()` binds a native Node `http` server and `getHttpServer()` returns it. The same application boots unchanged on Bun and Node.                         | `listen()` binds `Deno.serve` and `getHttpServer()` returns it. The same application boots unchanged on Bun, Node, and Deno.                |
| Native route detail     | `@Deprecated()` adds Elysia route detail.                                                                         | `Deprecation`, `Sunset`, and `Link` headers also reach guard refusals.                                                                                                                                           | Same as Hono and H3.                                                                                                                                         | Same as Hono and H3.                                                                                                                        |
| Inspection              | `inspectAponiaApplication` projects the compiled graph.                                                           | Use the Elysia inspection export to inspect portable decorated module classes.                                                                                                                                   | Same as Hono and H3.                                                                                                                                         | Same as Hono and H3.                                                                                                                        |
| First-party modules     | Includes the Elysia test kit and native integration APIs.                                                         | Neutral features run wherever their required capabilities exist. Examples include `cors`, `security`, `compression`, `session`, `openapi`, `graphql`, `mcp`, `devtools`, `rate-limit`, and the in-process queue. | Same as Hono and H3.                                                                                                                                         | Same as Hono and H3.                                                                                                                        |

### WebSocket deltas

All five platforms share the decorators, `{ event, data }` frames, exception
frames, duplicate checks, message validation, gateway filters, and generator
replies. Cloudflare Workers is not a platform: its gateways live in Durable
Objects, with the same decorators and frames. The host owns the upgrade and socket operations. See [WebSocket
gateways](./websockets.md) for examples and the transport contract.

| Feature                                          | Elysia                                                                                                                                               | Hono and H3                                                                                                                                           | Node                                                                                                       | Deno                                                                                                                                                                            |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Handshake guards                                 | Run before upgrade. A guard returning `false` gets `403`. Thrown errors follow Elysia's HTTP error handling.                                         | Run on open. A guard returning `false` or throwing closes the socket with `1008`.                                                                     | Run before upgrade. A guard returning `false` or throwing gets `403`.                                      | Run before upgrade. A guard returning `false` or throwing gets `403`.                                                                                                           |
| `origins`                                        | The native upgrade checks the allowlist.                                                                                                             | The Hono and H3 upgrade handlers check the allowlist. A host that cannot enforce it refuses the gateway.                                              | The Node upgrade handler checks the allowlist and refuses with `403`.                                      | The Deno upgrade handler checks the allowlist and refuses with `403`.                                                                                                           |
| `maxPayloadLength`, `idleTimeoutMs`, `sendPings` | AponiaJS passes these options per route. On Bun, Elysia uses the smallest configured limits and the last configured `sendPings` value across routes. | The Bun listener uses the smallest configured limits and enables pings if any gateway requests them. A host that owns the server sets its own policy. | The `ws` server enforces `maxPayload`; idle timeout and pings run on one 30-second sweep.                  | The dispatcher checks `maxPayloadLength` per message. Idle timeout runs on one 30-second sweep; `sendPings` has no wire effect — the web `WebSocket` API exposes no ping frame. |
| Per-message payload limits                       | The dispatcher checks the gateway's limit for messages that reach it.                                                                                | The shared dispatcher checks the gateway's limit for messages that reach it.                                                                          | The shared dispatcher checks the gateway's limit for messages that reach it.                               | The shared dispatcher checks the gateway's limit for messages that reach it.                                                                                                    |
| `application.close()`                            | Forces active connections closed by default.                                                                                                         | The managed method passes `true` to the Bun listener by default. Pass `false` to request a graceful stop.                                             | The managed method passes `true` to the Node listener by default. Pass `false` to request a graceful stop. | The managed method passes `true` to the Deno listener by default; the listener closes gracefully — a Deno server has no forced close.                                           |

## What a platform refuses

| Bootstrap code                 | What to check                                                                                                                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNSUPPORTED_PLATFORM_FEATURE` | Read the reported package, capability, and platform. The check runs before mounting. For a gateway on a host without upgrade support, the error identifies the platform, gateway, and path. |
| `DUPLICATE_WEBSOCKET_GATEWAY`  | Give each gateway a unique canonical path.                                                                                                                                                  |
| `DUPLICATE_WEBSOCKET_HANDLER`  | Give handlers unique event names. Elysia checks each gateway's subscriptions. Hono and H3 check subscriptions across the application.                                                       |
| `MISSING_PROVIDER`             | Make the application-level enhancer reachable from the root module.                                                                                                                         |

## Verifying a platform

First-party feature packages with request-path behavior exercise their
registrations on all five platforms. The route-based parity tests also
exercise delivery through the serverless Web Fetch adapter. Run a package's Bun
tests to check real requests. Run Vite+ to check the shared conformance contract
in `packages/common/test/support/platform-contract.ts` on Node; the Node lane
also runs its listener on Node, where the other platforms' listeners do not
exist. The Deno lane runs its listener through an injected `serve` stand-in,
because `Deno.serve` does not exist on Node; a real `deno run` is still the
verification that counts.

```bash
bun test packages/compression/test
bun test packages/cors/test
bun test packages/security/test
bun test packages/session/test
bun test packages/platform-hono
bun test packages/platform-h3
bun test packages/platform-node
bun test packages/platform-deno
bun test packages/platform-elysia
bun run test:vite-plus
```

[Elysia](../../packages/platform-elysia/README.md) ·
[Hono](../../packages/platform-hono/README.md) ·
[H3](../../packages/platform-h3/README.md) ·
[Node](../../packages/platform-node/README.md) ·
[Deno](../../packages/platform-deno/README.md) ·
[Plugin packages](../tooling/plugin-packages.md)
