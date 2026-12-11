# @aponiajs/platform-node

> AponiaJS on Node: the module graph, routes, validation, enhancers, and
> lifecycle run on a native Node `http` server instead of Bun.

```bash
bun add @aponiajs/platform-node@alpha
```

## Use it

```ts
import { AponiaFactory } from "@aponiajs/platform-node";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, { prefix: "/api" });
await application.listen(3000);
```

`AponiaFactory.create` returns a managed application: `handle(request)` answers
in-process, `listen(port)` binds a native Node `http` server,
`getHttpServer()` returns that server after `listen`, `get(token)` resolves
from the container, and `close()` runs the shutdown passes.
`AponiaFactory.createNative` returns the `NodeApplication`.

The same application boots unchanged on Bun and Node: the module, controllers,
and routes are identical; only the platform import changes. `Bun.env` is the
one application-side Bun API to avoid — read `process.env` instead — because
the same entrypoint runs under `node` too.

## Mount it inside a server the caller owns

```ts
import { createServer } from "node:http";
import { AponiaFactory, toNodeRequestListener } from "@aponiajs/platform-node";

const aponia = await AponiaFactory.create(AppModule);
const server = createServer(toNodeRequestListener(aponia));
server.listen(3000);
```

`toNodeRequestListener` is the Node equivalent of the Hono platform's
`toHonoPlatformHandler`: it answers the routes Aponia owns and answers `404`
itself for the rest, so a server that mounts nothing else behaves exactly as
`listen()` does.

## WebSocket gateways

A handler receives `@MessageBody()` and `@ConnectedSocket()`; `client.emit(event, data)`
answers one client, `@WebSocketServer()` gives a server whose `emit` broadcasts to
every client, and an ordinary result is emitted under the subscribed event.

A gateway upgrades through the `ws` peer, which is optional: an application
that mounts no gateway never loads it, and a graph that declares a gateway
while `ws` is absent is refused at boot with `UNSUPPORTED_PLATFORM_FEATURE`.
The JSON envelope is the same as on the other platforms: a client sends
`{ event, data }`, an ordinary result is emitted under the subscribed event, and
a failure is an `exception` frame with no stack or cause.

A gateway's guards run **before the socket opens**, through the gateway's
`handshake`. A guard returning `false` or throwing refuses the upgrade with an
HTTP `403`; the origin allowlist refuses with `403` the same way, and a path no
gateway mounts answers `404`. Hono and H3 run the same guards before the
upgrade — Hono in middleware, H3 in the crossws `upgrade` hook — and on every
platform the on-open guard is only a memoized fallback.

## Standalone WebSocket transport

A platform that needs WebSockets without a full HTTP framework can use the
`ws` transport directly. `NodeWebSocketRuntime` wraps a `ws` server in
`noServer` mode; the caller hands it the `upgrade` events of its own
`node:http` server, and it decides each upgrade with the same guard model the
platforms use — origin allowlist first, then the gateway's handshake guards,
so a refused client receives an HTTP refusal and never opens a socket:

```ts
import { createServer } from "node:http";
import { createGatewayDispatcher, type GatewayPlan } from "@aponiajs/common";
import { loadWs, NodeWebSocketRuntime } from "@aponiajs/platform-node";

class EchoGateway {
  ping(data: unknown): unknown {
    return data;
  }
}

const plan: GatewayPlan = {
  path: "/ws",
  handlers: [
    {
      event: "ping",
      propertyKey: "ping",
      parameters: [{ index: 0, kind: "message-body", property: undefined }],
    },
  ],
  guards: [],
};

const wsModule = await loadWs();
const runtime = new NodeWebSocketRuntime(wsModule!, {});
const dispatcher = createGatewayDispatcher(new EchoGateway(), plan, []);
const gateways = new Map([["/ws", { plan, hooks: dispatcher }]]);

const server = createServer();
server.on("upgrade", (request, socket, head) => runtime.upgrade(request, socket, head, gateways));
server.listen(3000);
```

`ws` is an optional peer, loaded through `loadWs()`; when it does not load,
the runtime cannot be built. This is the `ws` transport, not uWebSockets.js:
`ws` is already the Node platform's peer, it is pure Node with no native
binary, and its `noServer` mode hands the upgrade decision — and the raw
upgrade `Request` the handshake memoizes by — to the runtime, where
uWebSockets.js would own `listen` and the upgrade itself.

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
  `init()` re-runs the boot once; `getHttpServer()` is the bound Node server
  after `listen`. The repository's delivery adapters keep their narrower
  documented surface.
- The `versioning` option's header and media-type negotiation and the health
  probes are shared with the other platforms. Inspection is the Elysia
  platform's and is not provided here.
- `@Ip()` reads the socket address. The fallback order is a caller-stated
  `info.ip`, then the listener socket's `remoteAddress`, then `undefined`
  in-process. The address is the socket's, unnormalized: an IPv4 client on a
  dual-stack listener appears as `::ffff:127.0.0.1`.
- `file(settings, path, filename, options)` sets the shared
  `content-disposition` value and returns the file response, streamed from an
  opened descriptor. A file that cannot be opened throws.
- `staticAssets` serves directories with the shared path rule and headers.
  The content type comes from the platform's maintained MIME table, and a
  `Range` header answers one `bytes=start-end` range with `206` (or `416`
  past the end); a malformed or multi-range header is served whole.
- `cors`, `securityHeaders`, `etag`, and `compression` apply at the request
  boundary, so `handle`, `listen`, and a native instance answer alike.
- `listen` is a Node `http` server. The runtime is Node 24 or later; the same
  application also runs on Bun, where the listener is the same Node server
  reached through Bun's Node compatibility.
- A bare `ReadableStream` returned from a handler streams out on every
  platform, as does a stream wrapped in a `Response`.

## Bun API audit items this package resolves

The Bun-API audit (`docs/reference/bun-api-audit.md`) lists every direct Bun
API use in the repository. The Node platform resolves these in its own path:

- `Bun.serve` in the Hono and H3 hosts → `node:http` `createServer`; the
  static route table the boot compiles is consulted only for `GET` requests.
- `Bun.file` response bodies in the Hono and H3 static-asset openers →
  `node:fs` streams opened from a descriptor, with the content type from the
  maintained MIME table and `Range` support.
- `getConnInfo` / the Bun adapter for `@Ip()` → the listener socket's
  `remoteAddress`, with the fallback order above.
- The Bun WebSocket adapter (`hono/bun`, `crossws/adapters/bun`) → the `ws`
  peer, with the handshake-first upgrade the audit's D-10 spike proved.

Still open, outside this package: `Bun.password` in `@aponiajs/auth` (Node 24
`crypto.argon2Sync` reproduces Bun tags byte-for-byte, per the audit, but the
auth package still calls `Bun.password`); the Elysia compiler preload
`plugin` from `"bun"`; and `Bun.serve` inside `@aponiajs/platform-elysia`
itself, which stays Bun-only.

## Links

- [Repository guide](https://github.com/aponiajs/aponiajs/blob/tanya/AGENTS.md)
- [Adapters](https://github.com/aponiajs/aponiajs/blob/tanya/docs/platforms/adapters.md)
- [Platform parity](https://github.com/aponiajs/aponiajs/blob/tanya/docs/platforms/platform-parity.md)
