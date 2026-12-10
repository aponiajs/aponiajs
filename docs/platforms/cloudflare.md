# Cloudflare Workers

Deliver an Aponia application as a Cloudflare Worker, with WebSocket gateways
in Durable Objects. This page covers what the Workers delivery owns and where
it differs from the platforms. It does not repeat the shared contract: routes,
validation, enhancers, and lifecycle behave the same on every platform. See
[Platform parity](./platform-parity.md) for the comparison table.

## Use it

Boot the application on a fetch-native platform (Hono or H3) and export the
Worker entrypoint:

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
import { Context, type RouteContext } from "@aponiajs/common";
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
development, boot the same application on Hono or H3 and listen there; the
entrypoint above is the same application exported for the Worker.

## WebSocket gateways in Durable Objects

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
    // `CHAT_GATEWAY` is the Durable Object binding declared in wrangler.toml.
    // `DurableObjectNamespace` comes from the Worker's env types
    // (`@cloudflare/workers-types`); type the binding with the Worker's own
    // env interface in a real application.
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

One class serves one gateway path: `webSocketMessage` receives only the
socket, no request and no path, so a class that served several paths could
not route a resumed socket after hibernation. The class throws at creation
time when no gateway is recorded for its path.

When the object hibernates and wakes for a socket the rebuilt instance has
never seen, it re-runs the gateway's `open()` — guards and `handleConnection`
again — before dispatching the message. Gateway handlers MUST be idempotent
across resume. No timer runs while hibernating, so there is no idle sweep and
no ping policy: idle detection belongs to the client or to an alarm the
application sets itself.

## What the delivery owns

| Area            | Behavior                                                                                                                                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Listener        | None. The managed application's `listen` refuses with `UNSUPPORTED_PLATFORM_FEATURE`.                                                                                                                       |
| Bindings        | `env` arrives as `info.native`; `cloudflareEnv(context)` reads it, or `undefined` when none was threaded. Bindings are an open record: `Record<string, unknown>`.                                           |
| Background work | `ctx.waitUntil` arrives as `info.waitUntil`. Cron Triggers and Queues own scheduled and queued work.                                                                                                        |
| `@Ip()`         | Answers `undefined`: the runtime states no peer address. A route that needs the client address reads the `CF-Connecting-IP` header itself.                                                                  |
| Static assets   | Not served. The boot refuses a graph that declares `staticAssets` with `UNSUPPORTED_PLATFORM_FEATURE`. Serve files through Workers Static Assets.                                                           |
| WebSockets      | Durable Objects only. An upgrade that reaches the fetch handler answers `426` with the `WEBSOCKET_UPGRADE_REQUIRED` Problem Details code.                                                                   |
| Edge Node APIs  | Restricted. A feature package that uses `node:fs`, `node:net`, or `node:crypto` outside the Web Crypto surface fails on the edge even though it boots in-process. Keep Node-only packages out of the graph. |

## Failure behavior

| Situation                                          | Answer                                    |
| -------------------------------------------------- | ----------------------------------------- |
| `listen()` on the Workers host                     | `UNSUPPORTED_PLATFORM_FEATURE`            |
| A graph that declares `staticAssets`               | `UNSUPPORTED_PLATFORM_FEATURE` at boot    |
| A WebSocket upgrade that reaches the fetch handler | HTTP `426` (`WEBSOCKET_UPGRADE_REQUIRED`) |
| A WebSocket upgrade a guard refuses                | HTTP `403`, before any socket opens       |
| A WebSocket upgrade for an unknown path            | HTTP `404`                                |
| A WebSocket upgrade from a disallowed origin       | HTTP `403`                                |
| `createAponiaDurableObject` for an unrecorded path | Throws at class-creation time             |

## Verify it

```bash
bun test packages/cloudflare
```

The Bun lane boots real decorated modules and reads the answers in-process,
and drives the Durable Object through a `WebSocketPair` stand-in. The Vite+
lane runs the shared conformance contract. `workerd` is not on this machine,
so a real `wrangler dev` run is still the verification that counts.

```bash
bun run --cwd examples/cloudflare test:e2e
npx wrangler dev --cwd examples/cloudflare
```

[@aponiajs/cloudflare](../../packages/cloudflare/README.md) ·
[Platform parity](./platform-parity.md) ·
[HTTP platforms and delivery adapters](./adapters.md)
