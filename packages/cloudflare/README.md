# @aponiajs/cloudflare

> AponiaJS on Cloudflare Workers: the module graph, routes, validation,
> enhancers, and lifecycle delivered as a Worker fetch handler, with
> WebSocket gateways in Durable Objects.

```bash
bun add @aponiajs/cloudflare@alpha
```

## Use it

```ts
import { AponiaFactory } from "@aponiajs/platform-hono";
import { defineCloudflareWorker } from "@aponiajs/cloudflare";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, { prefix: "/api" });

export default defineCloudflareWorker(application);
```

Deploy it with Wrangler:

```bash
npx wrangler dev
npx wrangler deploy
```

`defineCloudflareWorker` returns a frozen `{ fetch }` entrypoint. The handler
threads the Worker's `env` into each request as `info.native` and
`ctx.waitUntil` as `info.waitUntil`, so a route reads its bindings through
`cloudflareEnv(context)`:

```ts
import { Context } from "@aponiajs/common";
import { cloudflareEnv } from "@aponiajs/cloudflare";

@Controller("files")
class FilesController {
  @Get(":key")
  read(@Context() context: RouteContext): Response {
    const env = cloudflareEnv(context);
    const bucket = env?.BUCKET as R2Bucket | undefined;
    // ...
  }
}
```

There is no `listen()` on Workers: the host states no listener. For local
development, boot the same application on a fetch-native platform (Hono or
H3) and listen there; the entrypoint above is the same application exported
for the Worker.

## WebSocket gateways

A gateway does not live in the fetch handler. It lives in a Durable Object,
one class per gateway path. Boot the application on the Cloudflare host so
the boot records the gateway graph, then hand the recorded map to the object:

```ts
import {
  AponiaFactory,
  createAponiaDurableObject,
  defineCloudflareWorker,
} from "@aponiajs/cloudflare";

const application = await AponiaFactory.create(AppModule);
const gateways = application.getHttpAdapter().gateways;

export class ChatGatewayObject extends createAponiaDurableObject(gateways, "/ws") {}

export default defineCloudflareWorker(application, {
  forwardUpgrade: async (request, env) => {
    // `CHAT_GATEWAY` is the Durable Object binding declared in wrangler.toml;
    // type it with the Worker's own env interface in a real application.
    const namespace = env.CHAT_GATEWAY as DurableObjectNamespace;
    const id = namespace.idFromName("chat");
    return await namespace.get(id).fetch(request);
  },
});
```

The `wrangler.toml` declares the binding and the class:

```toml
[[durable_objects.bindings]]
name = "CHAT_GATEWAY"
class_name = "ChatGatewayObject"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["ChatGatewayObject"]
```

A gateway upgrade that reaches the fetch handler answers `426` with the
`WEBSOCKET_UPGRADE_REQUIRED` Problem Details code, naming the Durable Object
as the upgrade path. A handler receives `@MessageBody()` and
`@ConnectedSocket()`; `client.emit(event, data)` answers one client,
`@WebSocketServer()` gives a server whose `emit` broadcasts to every client,
and an ordinary result is emitted under the subscribed event. The JSON
envelope is the same as on the other platforms: a client sends
`{ event, data }`, an ordinary result is emitted under the subscribed event,
and a failure is an `exception` frame with no stack or cause.

A gateway's guards run **before the socket opens**, through the gateway's
`handshake`. A guard returning `false` or throwing refuses the upgrade with an
HTTP `403`; the origin allowlist refuses with `403` the same way, and a path no
gateway mounts answers `404`.

When the object hibernates and wakes for a socket the rebuilt instance has
never seen, it re-runs the gateway's `open()` — guards and `handleConnection`
again — before dispatching the message. Gateway handlers must be idempotent
across resume. No timer runs while hibernating, so there is no idle sweep and
no ping policy: idle detection belongs to the client or to an alarm the
application sets itself.

## What a consumer can rely on

- Routes, validation, guards, interceptors, filters, pipes, middleware, the
  route prefix, URI version mounts from `@Version()`, SSE, and lifecycle are
  the same contract as `@aponiajs/platform-elysia`.
- HTTP guards, interceptors, and filters can inject request-scoped providers.
  A request-scoped `APP_GUARD` is resolved in its declaring module for each
  request. See the [enhancers guide](../../docs/build/enhancers.md).
- The managed application carries the same Nest surface as the Elysia platform:
  `useGlobalGuards`, `useGlobalInterceptors`, `useGlobalPipes`,
  `useGlobalFilters`, `enableCors`, `useSecurityHeaders`, `setGlobalPrefix`,
  `enableVersioning`, `enableShutdownHooks`, `useLogger`, `flushLogs`,
  `getHttpServer`, and `init()`. A configuration method records its state and
  `init()` re-runs the boot once. The repository's delivery adapters keep their
  narrower documented surface.
- The `versioning` option's header and media-type negotiation and the health
  probes are shared with the other platforms. Inspection is the Elysia
  platform's and is not provided here.
- `@Ip()` answers `undefined` on Workers: the runtime states no peer address.
  A route that needs the client address reads the `CF-Connecting-IP` header
  itself.
- `cors`, `securityHeaders`, `etag`, and `compression` apply at the request
  boundary, so `handle` and the Worker entrypoint answer alike.
- A stream wrapped in a `Response` streams out; a bare `ReadableStream`
  returned from a handler is JSON-encoded by the shared static fast dispatch,
  on every platform. Wrap the stream in a `Response` to stream it.
- `staticAssets` is not served by this package: the boot refuses a graph that
  declares it. Serve files through Workers Static Assets.
- Edge runtimes restrict Node APIs: a feature package that uses one —
  `node:fs`, `node:net`, `node:crypto` outside the Web Crypto surface —
  fails on the edge even though it boots in-process. Boot the application on
  a fetch-native platform (Hono or H3) and keep Node-only packages out of the
  graph; `Bun.*` APIs are unavailable too.

## Links

- [Repository guide](https://github.com/aponiajs/aponiajs/blob/tanya/AGENTS.md)
- [Adapters](https://github.com/aponiajs/aponiajs/blob/tanya/docs/platforms/adapters.md)
- [Platform parity](https://github.com/aponiajs/aponiajs/blob/tanya/docs/platforms/platform-parity.md)
