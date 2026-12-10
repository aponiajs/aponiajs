# @aponiajs/platform-deno

> AponiaJS on Deno: the module graph, routes, validation, enhancers, and
> lifecycle run on a native `Deno.serve` listener instead of Bun.

## Use it

```ts
import { AponiaFactory } from "@aponiajs/platform-deno";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, { prefix: "/api" });
await application.listen(3000);
```

Run it with Deno:

```bash
deno run --allow-net --allow-env src/main.ts
```

`AponiaFactory.create` returns a managed application: `handle(request)` answers
in-process, `listen(port)` binds `Deno.serve`,
`getHttpServer()` returns that server after `listen`, `get(token)` resolves
from the container, and `close()` runs the shutdown passes.
`AponiaFactory.createNative` returns the `DenoApplication`.

The same application boots unchanged on Bun, Node, and Deno: the module,
controllers, and routes are identical; only the platform import changes.
`Bun.env` is the one application-side Bun API to avoid — read `process.env`
instead — because the same entrypoint runs under Deno too.

## Mount it inside a server the caller owns

```ts
import { AponiaFactory, toDenoServeHandler } from "@aponiajs/platform-deno";

const aponia = await AponiaFactory.create(AppModule);
Deno.serve({ port: 3000 }, toDenoServeHandler(aponia));
```

`toDenoServeHandler` is the `Deno.serve` equivalent of the Hono platform's
`toHonoPlatformHandler`: it answers the routes Aponia owns and answers `404`
itself for the rest, so a handler that mounts nothing else behaves exactly as
`listen()` does. It threads `info.remoteAddr.hostname` through as the peer
address, so `@Ip()` reads the connecting client.

## WebSocket gateways

A handler receives `@MessageBody()` and `@ConnectedSocket()`; `client.emit(event, data)`
answers one client, `@WebSocketServer()` gives a server whose `emit` broadcasts to
every client, and an ordinary result is emitted under the subscribed event.

A gateway upgrades through `Deno.upgradeWebSocket`, which is optional: an
application that mounts no gateway never calls it, and a graph that declares a
gateway while no upgrade function is present is refused at boot with
`UNSUPPORTED_PLATFORM_FEATURE`. The JSON envelope is the same as on the other
platforms: a client sends `{ event, data }`, an ordinary result is emitted
under the subscribed event, and a failure is an `exception` frame with no
stack or cause.

A gateway's guards run **before the socket opens**, through the gateway's
`handshake`. A guard returning `false` or throwing refuses the upgrade with an
HTTP `403`; the origin allowlist refuses with `403` the same way, and a path no
gateway mounts answers `404`. Hono and H3 run the same guards when the socket
opens instead, because their adapters cannot answer the handshake.

The web `WebSocket` API exposes no ping frame, so `sendPings` has no wire
effect on Deno: the runtime keeps the idle sweep, which closes a socket idle
past `idleTimeout` with `1008`, but it cannot send a ping.

## What a consumer can rely on

- Routes, validation, guards, interceptors, filters, pipes, middleware, the
  route prefix, URI version mounts from `@Version()`, SSE, and lifecycle are the
  same contract as `@aponiajs/platform-elysia`.
- HTTP guards, interceptors, and filters can inject request-scoped providers.
  A request-scoped `APP_GUARD` is resolved in its declaring module for each
  request. See the [enhancers guide](../../docs/build/enhancers.md).
- The managed application carries the same Nest surface as the Elysia platform:
  `useGlobalGuards`, `useGlobalInterceptors`, `useGlobalPipes`,
  `useGlobalFilters`, `enableCors`, `useSecurityHeaders`, `setGlobalPrefix`,
  `enableVersioning`, `enableShutdownHooks`, `useLogger`, `flushLogs`,
  `getHttpServer`, and `init()`. A configuration method records its state and
  `init()` re-runs the boot once; `getHttpServer()` is the bound Deno server
  after `listen`. The repository's delivery adapters keep their narrower
  documented surface.
- The `versioning` option's header and media-type negotiation and the health
  probes are shared with the other platforms. Inspection is the Elysia
  platform's and is not provided here.
- `@Ip()` reads the peer address from the `Deno.serve` handler info. The
  fallback order is a caller-stated `info.ip`, then
  `info.remoteAddr.hostname`, then `undefined` in-process.
- `cors`, `securityHeaders`, `etag`, and `compression` apply at the request
  boundary, so `handle`, `listen`, and a native instance answer alike.
- `listen` is `Deno.serve`. The runtime is Deno 2 or later; the same
  application also runs on Bun and Node, where `listen` refuses with
  `UNSUPPORTED_PLATFORM_FEATURE` because no `Deno` global exists there.
- A stream wrapped in a `Response` streams out; a bare `ReadableStream`
  returned from a handler is JSON-encoded by the shared static fast dispatch,
  on every platform. Wrap the stream in a `Response` to stream it.
- `staticAssets` is not served by this platform: the boot refuses a graph
  that declares it. Serve files through Deno's own static file serving.

## Bun API audit items this package resolves

The Bun-API audit (`docs/reference/bun-api-audit.md`) lists every direct Bun
API use in the repository. The Deno platform resolves these in its own path:

- `Bun.serve` in the Hono and H3 hosts → `Deno.serve`; the static route
  table the boot compiles is consulted only for `GET` requests.
- `Bun.file` response bodies in the Hono and H3 static-asset openers → not
  applicable: this platform serves no static assets.
- `getConnInfo` / the Bun adapter for `@Ip()` → the `Deno.serve` handler
  info's `remoteAddr.hostname`, with the fallback order above.
- The Bun WebSocket adapter (`hono/bun`, `crossws/adapters/bun`) →
  `Deno.upgradeWebSocket`, with the handshake-first upgrade the audit's D-10
  spike proved.

Still open, outside this package: `Bun.password` in `@aponiajs/auth` (Node 24
`crypto.argon2Sync` reproduces Bun tags byte-for-byte, per the audit, but the
auth package still calls `Bun.password`); the Elysia compiler preload
`plugin` from `"bun"`; and `Bun.serve` inside `@aponiajs/platform-elysia`
itself, which stays Bun-only.

## Links

- [Repository guide](https://github.com/aponiajs/aponiajs/blob/release/beta/AGENTS.md)
- [Adapters](https://github.com/aponiajs/aponiajs/blob/release/beta/docs/platforms/adapters.md)
- [Platform parity](https://github.com/aponiajs/aponiajs/blob/release/beta/docs/platforms/platform-parity.md)
