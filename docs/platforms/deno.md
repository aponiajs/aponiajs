# Deno

Boot an Aponia application on Deno, on a native `Deno.serve` listener. This
page covers what the Deno platform owns and where it differs from the other
platforms. It does not repeat the shared contract: routes, validation,
enhancers, and lifecycle behave the same on every platform. See
[Platform parity](./platform-parity.md) for the comparison table.

## Use it

```ts
import { AponiaFactory } from "@aponiajs/platform-deno";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, { prefix: "/api" });
await application.listen(3000);
```

Run the entrypoint with Deno:

```bash
deno run --allow-net --allow-env src/main.ts
```

`AponiaFactory.create` returns a managed application: `handle(request)` answers
in-process, `listen(port)` binds `Deno.serve`, `getHttpServer()` returns that
server after `listen`, `get(token)` resolves from the container, and `close()`
runs the shutdown passes. `AponiaFactory.createNative` returns the
`DenoApplication`.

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

`toDenoServeHandler` answers the routes Aponia owns and answers `404` itself
for the rest, so a handler that mounts nothing else behaves exactly as
`listen()` does. It threads `info.remoteAddr.hostname` through as the peer
address, so `@Ip()` reads the connecting client.

## What the platform owns

| Area            | Behavior                                                                                                                                                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Listener        | `Deno.serve`. `close(force)` is graceful-only: a Deno server has no forced close, so `force` is accepted and ignored.                                                                                                                              |
| `@Ip()`         | A caller-stated `info.ip`, then `info.remoteAddr.hostname` from the `Deno.serve` handler info, then `undefined` in-process.                                                                                                                        |
| Static assets   | Not served. The boot refuses a graph that declares `staticAssets` with `UNSUPPORTED_PLATFORM_FEATURE`. Serve files through Deno's own static file serving.                                                                                         |
| WebSockets      | `Deno.upgradeWebSocket`. Guards run before the socket opens; a refusal answers HTTP `403`. The web `WebSocket` API has no ping frame, so `sendPings` has no wire effect; the idle sweep still closes a socket idle past `idleTimeout` with `1008`. |
| Static dispatch | The listener consults the compiled static table only for `GET` requests; every other method falls through to the platform's own router.                                                                                                            |

Where the `Deno` global does not exist — Bun, Node, or a test runner —
`listen()` refuses with `UNSUPPORTED_PLATFORM_FEATURE`, naming `deno run` as
the way to listen. `handle()` needs no Deno global, so the application still
boots and answers in-process on any runtime.

## Failure behavior

| Situation                                                   | Answer                                                              |
| ----------------------------------------------------------- | ------------------------------------------------------------------- |
| `listen()` without the Deno runtime                         | `UNSUPPORTED_PLATFORM_FEATURE` ("needs the Deno runtime to listen") |
| A graph that declares a gateway without an upgrade function | `UNSUPPORTED_PLATFORM_FEATURE` at boot                              |
| A graph that declares `staticAssets`                        | `UNSUPPORTED_PLATFORM_FEATURE` at boot                              |
| A WebSocket upgrade a guard refuses                         | HTTP `403`, before any socket opens                                 |
| A WebSocket upgrade for an unknown path                     | HTTP `404`                                                          |
| A WebSocket upgrade from a disallowed origin                | HTTP `403`                                                          |

## Verify it

```bash
bun test packages/platform-deno
```

The Bun lane boots real decorated modules and reads the answers in-process.
The Vite+ lane runs the shared conformance contract through an injected
`serve` stand-in, because `Deno.serve` does not exist on Node. A real
`deno run --allow-net` against the example is still the verification that
counts.

```bash
bun run --cwd examples/deno test:e2e
deno run --allow-net --allow-env examples/deno/src/main.ts
```

[@aponiajs/platform-deno](../../packages/platform-deno/README.md) ·
[Platform parity](./platform-parity.md) ·
[HTTP platforms and delivery adapters](./adapters.md)
