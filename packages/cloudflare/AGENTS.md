# @aponiajs/cloudflare — Agent Guide

Read the [repository guide](../../AGENTS.md) first. This file covers only what is
specific to this package.

## What this package owns

The Cloudflare Workers delivery of an Aponia application. It states only what
the runtime owns — how a Worker fetch handler answers, how bindings reach a
route through the request info, and how a gateway lives in a Durable Object —
and imports the shared request contract from `@aponiajs/platform-core`.

| Domain            | Owns                                                                           |
| ----------------- | ------------------------------------------------------------------------------ |
| `application/`    | `AponiaFactory`, the managed application type                                  |
| `worker/`         | `toCloudflareHandler`, `defineCloudflareWorker`, `cloudflareEnv`, the host     |
| `durable-object/` | `createAponiaDurableObject`, the gateway object                                |
| `interfaces/`     | `CloudflareEnv`, `CloudflareExecutionContext`, the Durable Object option types |

`src/index.ts` is the only public barrel.

## Invariants

- **The fetch host is not a listener.** There is no `listen()` on Workers:
  the host states no listener and the managed application's `listen` refuses
  with `UNSUPPORTED_PLATFORM_FEATURE`. The delivery is the fetch handler the
  Worker exports; local development listens on a fetch-native platform
  (Hono or H3) and the same application is exported as the Worker.
- **Bindings travel as `native`.** `toCloudflareHandler` threads the Worker's
  `env` into `application.handle` as `info.native` and `ctx.waitUntil` as
  `info.waitUntil`. A route reads bindings through `cloudflareEnv(context)`,
  which returns `undefined` when no binding was threaded. Bindings are an
  open record: the package cannot know a Worker's bindings ahead of time, so
  it does not type them beyond `Record<string, unknown>`.
- **No static assets, no background work.** The host states neither
  `mountStaticAssets` nor the `backgroundWork` capability: static files belong
  to Workers Static Assets, and background work belongs to Cron Triggers and
  Queues. The boot refuses a graph that declares `staticAssets`.
- **WebSockets live in the Durable Object, never in the fetch handler.** The
  host states no `websockets` capability. A gateway upgrade that reaches the
  fetch handler answers `426` with the `WEBSOCKET_UPGRADE_REQUIRED` Problem
  Details code, naming the Durable Object as the upgrade path. The caller
  routes the upgrade to the object with `forwardUpgrade`.
- **One Durable Object class serves one gateway path.** `webSocketMessage`
  receives only the socket, no request and no path, so a class that served
  several paths could not route a resumed socket after hibernation. The class
  is created per gateway path and throws at creation time when no gateway is
  recorded for that path.
- **Gateways upgrade before the socket opens.** The object answers the origin
  allowlist first, then the gateway's `handshake` guards, so a refused client
  receives an HTTP refusal, never an opened socket. The handshake verdict is
  memoized by the upgrade request, so `open()` does not evaluate the same
  guards a second time.
- **A hibernation wake re-runs `open()`.** When the runtime delivers a message
  for a socket the rebuilt instance has never seen, the object runs the
  gateway's `open()` first — guards and `handleConnection` again — before
  dispatching the message. Gateway handlers must be idempotent across resume.
- **No timer runs while hibernating.** The object keeps no idle sweep and no
  ping policy: `webSocketMessage` is the only wake-up, so idle detection
  belongs to the client or to an alarm the application sets itself.
- **`@Ip()` answers `undefined` on Workers.** The runtime states no peer
  address, so there is nothing to read. A route that needs the client address
  reads the `CF-Connecting-IP` header itself.
- **No platform depends on another.** This package names only `common` and
  `core`; `scripts/platform-independence.spec.ts` holds it.
- **No second container or guard pipeline.** Validation, enhancers, lifecycle,
  version negotiation, and the shared route handler belong to
  `@aponiajs/platform-core`.

## Tests

`src/**/*.spec.ts` under Bun boot real decorated modules through
`AponiaFactory.create` and read the answers in-process. `test/*.conformance.ts`
mirrors the public contract; the shared contract cases run through the same
`platformConformanceCases` as every other platform. The Durable Object tests
use a `WebSocketPair` stand-in and a state stand-in: `workerd` is not on this
machine, so a real Workers run is still the verification that counts.
