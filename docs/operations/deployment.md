# Deploying an AponiaJS Application

Before routing traffic to an AponiaJS application, choose who owns the listener, where state lives, and how instances leave service. This guide takes application operators from those decisions through a rollout check for a Bun server, a hosted handler, or a worker.

## The deployment contract

1. Complete bootstrap before enabling traffic. `AponiaFactory.create` rejects if configuration validation, a startup hook, or route or gateway registration fails. If a migration runs during bootstrap, await it before listening. An uncaught startup error exits the entrypoint with a nonzero status.
2. Choose a platform to boot the application. A listener serves the compiled routes on that platform. A delivery adapter forwards requests to `application.handle`, so guards, validation, filters, and Problem Details responses stay with the application. [HTTP platforms and delivery adapters](../platforms/adapters.md)
3. Decide which state has to survive a restart or be visible across replicas. Built-in memory stores belong to one process. Register each shared store explicitly before raising the replica count. [State ownership](#state-ownership)
4. Give the supervisor separate liveness and readiness signals. Enable the application's probes, then arrange for the host to remove a stopping instance from rotation. [Health and readiness](#health-and-readiness)

## Reference boot

Use a Bun entrypoint when the application owns its socket. This example boots `AppModule`, enables probes, and then binds `PORT` or `3000`. The listen option enables teardown when the process receives a stop signal.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, {
  logger: ["error", "warn", "log"],
  health: true,
});

await application.listen(Number(Bun.env.PORT ?? 3000), {
  shutdownSignals: true,
});
```

After startup, both default probe paths respond with `200` and `{ "status": "pass" }`. `shutdownSignals` opts the process into handling `SIGTERM` and `SIGINT` once `listen()` succeeds. For an application used by a worker or a test, call `application.close()` to run teardown without an HTTP listener. [Lifecycle](../build/lifecycle.md)

## Topology

| Shape                     | Choose it when                                     | Deployment step                                                                                                                                                                                                           |
| ------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Single process            | One replica can serve traffic.                     | Expose both probes. Use local stores for state you can afford to lose on restart.                                                                                                                                         |
| Multiple replicas         | A load balancer distributes traffic.               | Share state that must be consistent across replicas. Use sticky routing only when replica affinity meets the requirement.                                                                                                 |
| Serverless handler        | The host invokes a handler for each request.       | Export the handler the host expects. Use a shared store when state must survive across instances.                                                                                                                         |
| Message worker            | A process consumes message patterns or queue jobs. | Use `AponiaFactory.createApplicationContext` from `@aponiajs/platform-elysia` to boot the graph without mounting HTTP routes. Stop intake and drain work before the process exits.                                        |
| WebSocket-capable process | Clients hold long-lived connections.               | Use a platform and runtime with WebSocket support. Keep connection affinity where required. Use external publish/subscribe for messages across replicas and implement any room or namespace semantics in the application. |

An image can support several shapes through configuration. Make the store choice part of each deployment mode so a distributed deployment cannot fall back to local memory. [Platform parity](../platforms/platform-parity.md) · [WebSocket gateways](../platforms/websockets.md)

## State ownership

A request can reach a different replica from the previous one. Decide what that replica needs to know before you scale out.

| Capability                  | Built-in default                       | Multi-instance requirement                                                                                                                                                              |
| --------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session                     | `MemorySessionStore`                   | Share the session store or keep clients on one replica for the session's lifetime.                                                                                                      |
| Rate limit                  | `MemoryRateLimitStore`                 | Share counters to enforce one limit across replicas. Each local counter otherwise allows the full limit.                                                                                |
| Cache                       | Bounded in-memory store                | Use a shared cache when entries must be visible across replicas.                                                                                                                        |
| Auth refresh and revocation | In-memory token stores                 | Use shared stores so token rotation and revocation take effect on every replica.                                                                                                        |
| Queue and outbox            | In-process queue and outbox by default | Choose a durable backlog or broker when accepted work must survive a restart. The bundled SQLite adapters support persistence on disk. Coordinate consumers explicitly for shared work. |
| Request context             | `AsyncLocalStorage` within the process | Keep context per request. Propagate the request ID when work crosses a process boundary.                                                                                                |
| Devtools                    | In-process capture                     | Enable capture for development and use a separate production telemetry system.                                                                                                          |

See [Queues and outbox](../services/queues.md) for durability, consumption, and retries.

## Configuration and secrets

For a configuration provider declared with `provideConfiguration`, the process environment supplies the default source. A `source` record replaces the entire environment input. Use that form to supply test values. Use `provideConfigurationAsync` when an options factory must fetch secrets before boot. The factory can be asynchronous and the Standard Schema validator must return synchronously.

- Inject production secrets from the host's secret store. Keep credentials out of source, images, validation messages, and logs.
- Treat the validated value as a boot-time snapshot and redeploy to pick up a rotation. The provider passes through the schema's output, and the framework leaves that value unfrozen.
- For `INVALID_CONFIGURATION_VALUE`, examine the schema's `issues` and correct the named inputs. For `INVALID_CONFIGURATION`, check `reason`. `not-a-standard-schema` means the declaration or result is invalid. `asynchronous-validation` means the validator returned a Promise or thenable. Review issue output before sharing it because the schema can include input values.
- Use one configuration token per bounded context. Export the token when an importing module needs the value.

See [Configuration](../build/configuration.md) for the declaration, validation, and visibility rules.

## Health and readiness

Use liveness to decide whether an instance is answering. Use readiness to decide whether it should accept traffic. `health: true` enables both on Elysia, Hono, H3, Node, and Deno. These routes have no route-specific guard, interceptor, or filter.

| Probe     | Default path        | Status                                                              | Body                                             |
| --------- | ------------------- | ------------------------------------------------------------------- | ------------------------------------------------ |
| Liveness  | `GET /health/live`  | `200` while the process answers                                     | `{ "status": "pass" }`                           |
| Readiness | `GET /health/ready` | `200` until shutdown begins, then `503` while the server can answer | `{ "status": "pass" }` or `{ "status": "fail" }` |

Both routes return `application/health+json` and `Cache-Control: no-store`. Set `health` to `{ livenessPath, readinessPath }` to change the paths. The probes mount outside the module graph and are absent from inspection output and generated artifacts. Boot fails with `DUPLICATE_ROUTE` if a compiled controller's `GET` route claims a probe path or if the two probe paths match.

Built-in readiness tracks the application lifecycle. If a dependency must be ready before you route traffic, expose a dedicated check and point the orchestrator at that route. Keep probes accessible to the supervisor on its configured network and authentication path. [Readiness and liveness](../build/lifecycle.md#readiness-and-liveness)

## Graceful shutdown

The signal handlers and `application.close()` use the same lifecycle order on listening platforms.

1. Readiness flips to `503` before the first shutdown hook starts. Liveness keeps answering while the instance is reachable.
2. `beforeApplicationShutdown` runs on the hooked providers and controllers.
3. The listener stops. `close()` defaults to closing active connections. Call `close(false)` when your shutdown path needs the listener to stop accepting new connections and wait for active work to finish.
4. `onModuleDestroy` runs in reverse module order.
5. `onApplicationShutdown` runs on the hooked providers and controllers.

With `shutdownSignals` enabled, the first `SIGTERM` or `SIGINT` runs teardown and then re-raises that signal to preserve its exit status. A second signal reaches the default action immediately. The system logger reports failed hooks while the remaining hooks run. A hook that never settles can still block teardown.

Remove the instance from rotation and allow requests to drain before issuing a stop signal when open connections must finish. Set the host's termination grace period above the expected request and teardown time. [Stopping on a signal](../build/lifecycle.md#stopping-on-a-signal)

## Observability baseline

| Signal      | Source                                                                      | Deployment step                                                                                                   |
| ----------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Logs        | The system logger records bootstrap decisions and unhandled route failures. | Write a structured event for each failed request with the request ID, method, route pattern, status, and latency. |
| Correlation | `RequestContextModule` reads or generates `x-request-id` by default.        | Carry the ID through related calls. Set `echo: false` to disable the response header.                             |
| Devtools    | `@aponiajs/devtools` captures application data when enabled.                | Restrict this tool to development and send production telemetry to the configured backend.                        |

Keep credentials, cookies, and raw request bodies out of logs. Include user or tenant identifiers only when the application's data policy allows it. [Logging](../build/logging.md) · [Request context](../build/request-context.md)

## Failure modes

| Symptom                                                  | First check                                                                            | Action                                                                                                                  |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| The process exits during boot                            | Check the error code, error details, and boot log.                                     | Correct invalid configuration, a missing provider, a route collision, or a failed startup hook before enabling traffic. |
| Readiness returns `503` after deployment                 | Check whether shutdown has started. Check the startup log if the probe cannot connect. | Confirm the instance finished booting and check for a stop signal or a failing dependency check you added.              |
| Sessions or logins disappear across replicas             | Check the session and auth store registrations.                                        | Supply shared stores or keep session traffic on the same replica when affinity is sufficient.                           |
| The effective rate limit changes with replica count      | Check whether each process owns a counter.                                             | Use a shared rate-limit store for a limit that applies across replicas.                                                 |
| Queued jobs disappear after restart                      | Check whether the backlog is in memory.                                                | Use a durable backlog or broker when work must survive the process.                                                     |
| WebSocket clients reconnect during a rollout             | Check replica restarts and load-balancer routing.                                      | Check connection affinity. Use external publish/subscribe when a message must reach sockets owned by other replicas.    |
| A route returns a generic `500` Problem Details response | Look for a matching request ID in the application log.                                 | Diagnose the exception using the server-side stack and cause.                                                           |

## Rollout checklist

1. Validate configuration in the target environment. Confirm each required shared store is registered.
2. Run migrations before the new version receives traffic. Keep the schema compatible with the previous version throughout the rollout.
3. For a listening application, configure the supervisor's probe paths, stop signals, and termination grace period. For a hosted handler, use the host's invocation and lifecycle settings.
4. Smoke-test both probes where enabled and send a request to a real route through the target host. For a listening deployment, confirm that stopping a replica removes it from rotation.
5. To roll back, restore the previous image and configuration together. Reverse a schema change only with a reverse migration.

## Serverless and runtime platforms

Choose the handler format the host accepts. Boot the application once at module scope and let the host own incoming traffic and shutdown.

1. Use `toFetchHandler` from `@aponiajs/serverless` for a Web Fetch host. Use `createLambdaHandler` for AWS Lambda behind API Gateway with proxy payload version 1.0 or 2.0, behind an Application Load Balancer, or behind a Lambda Function URL — the handler detects the trigger from the event shape. Use `createStreamingLambdaHandler` instead when large bodies or SSE must stream instead of buffering. Use `createAzureFunctionsHandler` for Azure Functions (Node.js v4 HTTP trigger) and `createGcpFunctionHandler` for Google Cloud Functions (1st gen and 2nd gen). Deploy the handler export without calling `application.listen()`. Traffic invokes the handler directly. [Serverless package](../../packages/serverless/README.md)
2. To use Nitro, boot the graph on a platform such as `@aponiajs/platform-h3`. Export `toNitroHandler(application)` from a Nitro server route. Nitro owns the listener and forwards requests to the booted application, including any probe routes it exposes through that mount. The adapter supplies no probes or signal handlers of its own. Nitro support is experimental while its runtime is a release candidate. [Nitro adapter](../platforms/adapters.md#nitro)
3. To run Hono, H3, or Node as the primary server, use that platform package's `AponiaFactory` and call `application.listen()`. All three platforms support `health` and `shutdownSignals` on the listening path. [Platform selection](../platforms/adapters.md#platforms)
4. To run Deno as the primary server, use `AponiaFactory` from `@aponiajs/platform-deno` and call `application.listen()`. Run the entrypoint with `deno run --allow-net --allow-env`. The same application boots unchanged on Bun, Node, and Deno. [Deno platform](../platforms/deno.md)
5. To deploy on Cloudflare Workers, boot on a fetch-native platform (Hono or H3) and export `defineCloudflareWorker(application)` from `@aponiajs/cloudflare`. Deploy with `wrangler deploy`. WebSocket gateways live in Durable Objects, one class per gateway path, created with `createAponiaDurableObject(gateways, path)`; an upgrade that reaches the fetch handler answers `426`. Bindings arrive as `env` and are read through `cloudflareEnv(context)`. [Cloudflare Workers](../platforms/cloudflare.md)
6. To deploy on Vercel or Netlify Edge, boot on a fetch-native platform (Hono or H3) and export `toVercelHandler(application)` or `toNetlifyHandler(application)` from `@aponiajs/serverless` as the Edge Function's default export. Edge runtimes restrict Node APIs: keep Node-only packages out of the graph. [Vercel and Netlify Edge](../platforms/adapters.md#vercel-and-netlify-edge-functions)

## A reference deployment

The `examples/reference` application ties together validated configuration, a boot migration on Drizzle, JSON Web Token (JWT) login with role guards, a queued audit job, and both probes. It uses an in-memory SQLite database so every run starts with fresh state.

From the framework repository root, run `bun run example:reference`. With the default configuration, send `GET /public/ping` to port `3130` and expect `{ "service": "aponia-reference" }`. Then request `/health/live` and `/health/ready` and expect `200` from each. Run `bun run test:examples` to verify the example's HTTP responses, role checks, and queued audit. [Reference application](../../examples/reference/README.md) · [Elysia platform](../../packages/platform-elysia/README.md)
