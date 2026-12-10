# @aponiajs/platform-node — Agent Guide

Read the [repository guide](../../AGENTS.md) first. This file covers only what is
specific to this package.

## What this package owns

The Node binding of an Aponia application. It states only what the runtime owns —
how a native Node `http` server is created, how each compiled route is matched
by the platform's own router, how static files are answered from disk, and how
WebSocket upgrades reach the gateway through `ws` — and imports the shared
request contract from `@aponiajs/platform-core`.

| Domain         | Owns                                                                                |
| -------------- | ----------------------------------------------------------------------------------- |
| `application/` | `AponiaFactory`, the managed application type, `toNodeRequestListener`              |
| `host/`        | `createNodeHost`, the Node listener, the route matcher, request/response conversion |
| `routing/`     | `downloadFile`, the MIME table, the shared disposition header over a file stream    |

`src/index.ts` is the only public barrel.

## Invariants

- **Routes are the platform's own.** No shared general route matcher exists in
  the repository, so the Node router matches `:param` segments and a trailing
  `*` itself, in mount order; the boot already sorted mounts by specificity.
  A `HEAD` request answers through a `GET` route when no `HEAD` route is
  mounted, the same fallback the other platforms apply.
- **The listener is Node's `http` server.** `listen()` binds `http.createServer`
  and `getHttpServer()` returns that server; it is `undefined` before `listen`.
  The same application boots unchanged on Bun and Node.
- **`ws` is an optional peer, never a bundled dependency.** The host loads it
  through an injectable loader; when it does not load, the host states no
  `websockets` capability and no `mountGateway`, and the boot refuses a graph
  that declares a gateway with `UNSUPPORTED_PLATFORM_FEATURE`. An application
  that never mounts this platform does not install `ws` through it.
- **Gateways upgrade before the socket opens.** The `ws` runtime answers the
  origin allowlist first, then the gateway's `handshake` guards, so a refused
  client receives an HTTP refusal, never an opened socket. The handshake verdict
  is memoized by the upgrade request, so `open()` does not evaluate the same
  guards a second time. Hono and H3 run the same handshake before the upgrade,
  so their on-open guard is the same memoized fallback.
- **`@Ip()` reads the socket address.** The fallback order is a caller-stated
  `info.ip`, then the listener socket's `remoteAddress`, then `undefined`
  in-process. The address is the socket's, unnormalized: an IPv4 client on a
  dual-stack listener appears as `::ffff:127.0.0.1`.
- **Static files stream from an opened descriptor.** The opener opens the file
  first and streams from the descriptor, so a file deleted after the response
  is built still reads; the content type comes from the maintained MIME table,
  because a Node stream carries no type of its own. A `Range` header is
  answered with one `bytes=start-end` range (`206`, or `416` past the end); a
  malformed or multi-range header falls through to the full file.
- **A bare `ReadableStream` return streams.** The shared static fast dispatch
  in `@aponiajs/core` streams it like any other platform; a stream wrapped in
  a `Response` is the same shape. The fast path lives in `@aponiajs/core`, so
  a streaming change belongs there, not in this package.
- **No platform depends on another.** This package names only `common` and
  `core`; `scripts/platform-independence.spec.ts` holds it.
- **`fastDispatch` (`O(1)` static dispatch).** By default (`fastDispatch !== false`),
  eligible static routes dispatch through `compileStaticDispatchTable`. The
  Node listener consults the compiled table only for `GET` requests — its
  wrapper answers `404` for any other method — and every other method falls
  through to the platform's own router.
- **No second container or guard pipeline.** Validation, enhancers, lifecycle,
  version negotiation, and the shared route handler belong to
  `@aponiajs/platform-core`.

## Tests

`src/**/*.spec.ts` under Bun boot real decorated modules through
`AponiaFactory.create` and read the answers over the wire and in-process.
`test/*.conformance.ts` mirrors the public contract and, unlike the Hono and H3
lanes, MAY call `listen`: the lane runs on Node, where the Node listener
exists. The shared contract cases run through the same
`platformConformanceCases` as every other platform. The WebSocket runtime
takes an optional sweep-interval override (default 30 s) so the ping and idle
policies are observable in a test without waiting out the production cadence;
the listener always uses the default.
