# HTTP Platforms and Delivery Adapters

Choose a platform to boot your modules and mount their routes. Use a delivery
adapter when a service such as Nitro or AWS Lambda owns the server and needs to
forward requests to an application you have already booted.

| Host                        | Kind     | Boots the graph | Owns routing |
| --------------------------- | -------- | --------------- | ------------ |
| `@aponiajs/platform-elysia` | Platform | yes             | yes          |
| `@aponiajs/platform-hono`   | Platform | yes             | yes          |
| `@aponiajs/platform-h3`     | Platform | yes             | yes          |
| `@aponiajs/platform-node`   | Platform | yes             | yes          |
| `@aponiajs/platform-deno`   | Platform | yes             | yes          |
| `@aponiajs/serverless`      | Adapter  | no              | no           |
| `@aponiajs/nitro`           | Adapter  | no              | no           |
| `@aponiajs/cloudflare`      | Adapter  | yes, by factory | no           |

`@aponiajs/cloudflare` has two shapes: `defineCloudflareWorker` wraps an application already booted on a fetch-native platform, while its own `AponiaFactory.create` boots the graph for the Durable Object path. See [Cloudflare Workers](./cloudflare.md).

Each platform registers routes with its own runtime. The shared code in
`@aponiajs/common` and `@aponiajs/core` supplies descriptor lowering and the
request pipeline. The platform packages depend on those packages and their own
runtime peers. `scripts/platform-independence.spec.ts` checks that independence.
See [Platform parity](./platform-parity.md) for the shared contract and runtime
differences.

## Two adapter shapes

The five HTTP platforms return managed applications that implement
`AponiaApplicationContract`. The contract covers request handling, listening,
dependency lookup, application configuration, and shutdown. See the
[application object](../build/migrating-from-nest.md#the-application-object) for
its methods and their NestJS equivalents.

| Platform    | How it mounts routes                                                                                                                                                    |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hono and H3 | Each factory compiles the graph and passes its routes to a `KernelAdapter`. The adapter registers them on the host router.                                              |
| Node        | The factory compiles the graph and passes its routes to a `KernelAdapter`. The adapter matches them with the platform's own router and listens on a Node `http` server. |
| Deno        | The factory compiles the graph and passes its routes to a `KernelAdapter`. The adapter matches them with the platform's own router and listens on `Deno.serve`.         |
| Elysia      | The factory mounts routes with Elysia's executor, validation, and plugin composition. Elysia also supplies `HandlerContext` and Eden types.                             |

Delivery adapters wrap a booted application in the entrypoint the host expects.
For example, Web Fetch uses a function that accepts a `Request` and returns a
`Response` or a promise of one.

## Platforms

Elysia is the default HTTP platform. Import its factory and give it the root
module. `listen()` starts the server and resolves with the application.
`getUrl()` returns its bound address. `getHttpAdapter()` returns the native
application object.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule);
await application.listen(3000);
application.getUrl();
application.getHttpAdapter(); // the runtime's own application object
```

To boot the same root module on Hono, import `AponiaFactory` from
`@aponiajs/platform-hono`. Pass factory options as the second argument. This
example mounts the compiled routes under `/api`.

```ts
import { AponiaFactory } from "@aponiajs/platform-hono";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, { prefix: "/api" });
await application.listen(3000);
```

For H3, import the factory from `@aponiajs/platform-h3` and use the same call.

For Node, import the factory from `@aponiajs/platform-node` and use the same
call. `listen()` binds a native Node `http` server and `getHttpServer()`
returns it. The same application boots unchanged on Bun and Node.

For Deno, import the factory from `@aponiajs/platform-deno` and use the same
call. `listen()` binds `Deno.serve` and `getHttpServer()` returns it. Run the
entrypoint with `deno run --allow-net --allow-env`; the same application boots
unchanged on Bun, Node, and Deno. Where the `Deno` global does not exist,
`listen()` refuses with `UNSUPPORTED_PLATFORM_FEATURE`.

If you need the native Hono or H3 application, call `createNative`. To mount a
booted application as middleware in an existing host, use
`toHonoPlatformHandler(application)` or `toH3PlatformHandler(application)`.
Register the middleware after any host middleware that must run first. A request
with no matching Aponia route continues down the host's middleware chain.
To mount a booted application in a server the caller owns on Node, use
`toNodeRequestListener(application)` as the server's request listener; it
answers the routes Aponia owns and answers `404` for the rest. To mount a
booted application in a `Deno.serve` handler the caller owns, use
`toDenoServeHandler(application)`; it answers the routes Aponia owns and
answers `404` for the rest.

## Delivery adapters

Configure and boot your application on a platform first. Then wrap it with
`toNitroHandler(application)`, `toFetchHandler(application)` for a Web Fetch
host, `createLambdaHandler(application)` for AWS Lambda,
`createAzureFunctionsHandler(application)` for Azure Functions,
`createGcpFunctionHandler(application)` for Google Cloud Functions, or
`defineCloudflareWorker(application)` for a Cloudflare Worker. The handler
forwards requests and returns the application's responses to the host, which
owns the listener. Apply application configuration to the managed application
before passing it to the handler.

### Nitro

When Nitro owns the server, boot on H3 and export the handler from a catch-all
Nitro route. Nitro support is experimental while its current release is a release
candidate.

```ts
// server/routes/[...all].ts
import { AponiaFactory } from "@aponiajs/platform-h3";
import { toNitroHandler } from "@aponiajs/nitro";
import { AppModule } from "../../app.module.ts";

const application = await AponiaFactory.create(AppModule, { logger: false });
export default toNitroHandler(application);
```

Nitro receives the request first. AponiaJS still matches it against your
application's routes and runs the configured guards, validators, and filters.

### Cloudflare Workers

When Workers owns the server, boot on a fetch-native platform (Hono or H3)
and export the Worker entrypoint. The handler threads the Worker's `env` into
each request as `info.native` and `ctx.waitUntil` as `info.waitUntil`.

```ts
// src/main.ts
import { AponiaFactory } from "@aponiajs/platform-hono";
import { defineCloudflareWorker } from "@aponiajs/cloudflare";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, { logger: false });
export default defineCloudflareWorker(application);
```

WebSocket gateways do not live in the fetch handler: they live in a Durable
Object, one class per gateway path, created with
`createAponiaDurableObject(gateways, path)`. An upgrade that reaches the fetch
handler answers `426`. See [Cloudflare](./cloudflare.md).

### Vercel and Netlify Edge Functions

Vercel and Netlify Edge Functions share one fetch delivery adapter: both hosts
accept a default export that takes a `Request` and returns a `Response`. Boot
on a fetch-native platform (Hono or H3) and export the handler under the name
that states the host.

```ts
// api/index.ts (Vercel) or netlify/edge-functions/api.ts (Netlify)
import { AponiaFactory } from "@aponiajs/platform-hono";
import { toVercelHandler } from "@aponiajs/serverless";
import { AppModule } from "../../app.module.ts";

const application = await AponiaFactory.create(AppModule, { logger: false });
export default toVercelHandler(application);
export const config = { runtime: "edge" };
```

Use `toNetlifyHandler(application)` for the Netlify entrypoint, with
`export const config = { path: "/*" }` beside it. Edge runtimes restrict Node
APIs: a feature package that uses one fails on the edge even though it boots
in-process, so keep Node-only packages out of the graph.

## Response policies

Use factory options to apply shared policies to the HTTP request boundary. This
configuration allows requests from `https://app.example` with credentials, adds
security headers and entity tags, and sets a compression threshold of 1,024 bytes.

```ts
const application = await AponiaFactory.create(AppModule, {
  cors: { origin: "https://app.example", credentials: true },
  securityHeaders: true,
  etag: true,
  compression: { threshold: 1024 },
});
```

| Option            | Behavior                                                                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cors`            | Answers cross-origin resource sharing (CORS) preflight before routing and applies CORS headers to responses.                                                      |
| `securityHeaders` | Applies defaults including `nosniff`, `SAMEORIGIN`, and HTTP Strict Transport Security (HSTS). Set a field to a string to override it or to `false` to remove it. |
| `etag`            | Generates a SHA-1 `ETag` for eligible `200` responses without one. The tag is weak by default. A matching `If-None-Match` receives `304`.                         |
| `compression`     | Gzips eligible text-like responses when the request advertises gzip. A known `Content-Length` below the threshold skips compression.                              |

After the preflight check, the response policies act on the final response. This
includes responses from a route, a filter, the default Problem Details mapping,
or a static file handler. The managed `handle()` path, the listener, and the
native application use the same boundary. Range requests stay with the runtime.

## WebSockets

Choose a host that can upgrade requests before registering a gateway. Hono
upgrades through `hono/bun`, H3 through `crossws`, Node through the optional
`ws` peer, Deno through `Deno.upgradeWebSocket`, and Elysia through its native
WebSocket capability. H3 can register upgrades on its native application and on
its Bun listener. Node and Deno run a gateway's guards before the socket opens,
so a refused upgrade answers HTTP `403` instead of opening a socket. On
Cloudflare Workers a gateway lives in a Durable Object, not in the fetch
handler. A host with no gateway capability fails at bootstrap with
`UNSUPPORTED_PLATFORM_FEATURE`. See [WebSocket gateways](./websockets.md) for
socket types, the `{ event, data }` wire format, and reply behavior.

## Static Fast-Dispatch (`fastDispatch`)

All five platforms enable constant-time static dispatch by default
(`fastDispatch: true`). Eligible zero-argument static routes can bypass the
router in `handle()`. Hono and H3 also register eligible routes with
`Bun.serve({ routes })` when you call `listen()`; Node and Deno consult the
compiled table only for `GET` requests when you call `listen()`, and every
other method falls through to the platform's own router.

Middleware, HTTP policies, request hooks, versioning, request context, static
assets, native plugins, and global pipes can rule out the fast path. Set
`fastDispatch: false` in the factory options to send all requests through the
native router.

## Boundaries

The delivery adapter translates the HTTP request envelope. The application keeps
its container, route table, and guards. WebSocket gateways require a platform
listener or a host integration that handles the upgrade. Configure authentication,
CORS, timeouts, and graceful shutdown where the application or runtime owns them.

Run `bun test scripts/platform-independence.spec.ts scripts/platform-parity.spec.ts`
to check platform boundaries and the documentation contract.

[Elysia](../../packages/platform-elysia/README.md) ·
[Hono](../../packages/platform-hono/README.md) ·
[H3](../../packages/platform-h3/README.md) ·
[Node](../../packages/platform-node/README.md) ·
[Deno](../../packages/platform-deno/README.md) ·
[Nitro](../../packages/nitro/README.md) ·
[Serverless](../../packages/serverless/README.md) ·
[Cloudflare](../../packages/cloudflare/README.md)
