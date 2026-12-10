# @aponiajs/platform-deno — Agent Guide

Read the [repository guide](../../AGENTS.md) first. This file covers only what is
specific to this package.

## What this package owns

The Deno binding of an Aponia application. It states only what the runtime owns —
how a native `Deno.serve` listener is created, how each compiled route is matched
by the platform's own router, and how WebSocket upgrades reach the gateway through
`Deno.upgradeWebSocket` — and imports the shared request contract from
`@aponiajs/platform-core`.

| Domain         | Owns                                                                          |
| -------------- | ----------------------------------------------------------------------------- |
| `application/` | `AponiaFactory`, the managed application type, `toDenoServeHandler`           |
| `host/`        | `createDenoHost`, the Deno listener, the route matcher, the WebSocket runtime |

`src/index.ts` is the only public barrel.

## Invariants

- **Routes are the platform's own.** No shared general route matcher exists in
  the repository, so the Deno router matches `:param` segments and a trailing
  `*` itself, in mount order; the boot already sorted mounts by specificity.
  A `HEAD` request answers through a `GET` route when no `HEAD` route is
  mounted, the same fallback the other platforms apply.
- **The listener is `Deno.serve`.** `listen()` calls the `serve` function the
  host was created with — the real `Deno.serve` on Deno, an injected stand-in
  in tests — and `getHttpServer()` returns that server; it is `undefined`
  before `listen`. Where the `Deno` global does not exist, the host is created
  without a `serve` function and `listen()` refuses with
  `UNSUPPORTED_PLATFORM_FEATURE`, naming `deno run` as the way to listen.
  The same application boots unchanged on Bun, Node, and Deno.
- **No static assets.** The host states no `mountStaticAssets`, so the boot
  refuses a graph that declares `staticAssets` with
  `UNSUPPORTED_PLATFORM_FEATURE`. Deno serves files through its own static
  file serving, not through this platform.
- **Gateways upgrade before the socket opens.** The WebSocket runtime answers
  the origin allowlist first, then the gateway's `handshake` guards, so a
  refused client receives an HTTP refusal, never an opened socket. The
  handshake verdict is memoized by the upgrade request, so `open()` does not
  evaluate the same guards a second time. Hono and H3 keep on-open behavior
  because they never call `handshake`.
- **The web `WebSocket` API has no ping frame.** `sendPings` therefore has no
  wire effect on Deno: the runtime keeps the idle sweep, which closes a socket
  idle past `idleTimeout` with `1008`, but it cannot send a ping. Do not fake
  one by sending an application-level message; the gateway contract has no
  such frame.
- **The runtime owns topics in memory.** The Deno runtime keeps its own topic
  subscriptions; a broadcast reaches only the sockets on this isolate. There
  is no cross-isolate pub/sub here.
- **`@Ip()` reads the serve info.** The fallback order is a caller-stated
  `info.ip`, then `info.remoteAddr.hostname` from the `Deno.serve` handler
  info, then `undefined` in-process.
- **`close(force)` is graceful-only.** A Deno server has no forced close, so
  `force` is accepted and ignored; `close()` shuts the server down and waits
  for in-flight requests.
- **A bare `ReadableStream` return is JSON-encoded by the shared static fast
  dispatch.** That is pre-existing framework behavior, not a Deno behavior: a
  stream wrapped in a `Response` is the shape the framework streams. Do not
  "fix" it in this package; the fast path lives in `@aponiajs/core`.
- **No platform depends on another.** This package names only `common` and
  `core`; `scripts/platform-independence.spec.ts` holds it.
- **`fastDispatch` (`O(1)` static dispatch).** By default (`fastDispatch !== false`),
  eligible static routes dispatch through `compileStaticDispatchTable`. The
  Deno listener consults the compiled table only for `GET` requests — its
  wrapper answers `404` for any other method — and every other method falls
  through to the platform's own router.
- **No second container or guard pipeline.** Validation, enhancers, lifecycle,
  version negotiation, and the shared route handler belong to
  `@aponiajs/platform-core`.

## Tests

`src/**/*.spec.ts` under Bun boot real decorated modules through
`AponiaFactory.create` and read the answers in-process. `test/*.conformance.ts`
mirrors the public contract and MAY call `listen` only through an injected
`serve` stand-in: the lane runs on Node, where `Deno.serve` does not exist, so
a real Deno run is still the verification that counts. The shared contract
cases run through the same `platformConformanceCases` as every other platform.
The WebSocket runtime takes an optional sweep-interval override (default 30 s)
so the ping and idle policies are observable in a test without waiting out the
production cadence; the listener always uses the default.
