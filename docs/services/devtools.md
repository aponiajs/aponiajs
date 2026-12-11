# Devtools

Inspect a running AponiaJS application when you need to find a route, check its
pipeline, or understand what the module graph contains. `@aponiajs/devtools`
adds read-only diagnostics under `/__devtools` on the application's own HTTP
server. Enable it explicitly and restrict who can reach the surface.

## Use it

Install the package in an existing AponiaJS application.

```bash
bun add @aponiajs/devtools
```

Import `DevtoolsModule.forRoot` before booting the application. This example
uses an in-process request to look up one compiled route with request capture
and system logging disabled.

```ts
import { Controller, Get, Module } from "@aponiajs/common";
import { DevtoolsModule } from "@aponiajs/devtools";
import { AponiaFactory } from "@aponiajs/platform-elysia";

@Controller("widgets")
class WidgetsController {
  @Get()
  list(): string {
    return "ok";
  }
}

@Module({
  imports: [DevtoolsModule.forRoot({ enabled: Bun.env.NODE_ENV !== "production", capture: false })],
  controllers: [WidgetsController],
})
export class AppModule {}

const application = await AponiaFactory.create(AppModule, { logger: false });
const response = await application.handle(new Request("http://localhost/__devtools/routes"));
console.log(response.status, await response.text());
await application.close();
```

Run the file with `bun run src/main.ts` in development. The response is `200`
and the JSON route list includes `GET /widgets`. With `NODE_ENV=production`
the example returns `404`. That environment check belongs to the registration
above. `enabled: false` leaves the module inert, with no provider or controller.
If you call `listen()`, use the same address and port as the application to
open `/__devtools` in a browser.

## Endpoints

| Path                   | Returns                                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `/__devtools`          | An HTML page for inspecting the application                                                                |
| `/__devtools/meta`     | The contract version, boot release, and artifact stamps                                                    |
| `/__devtools/graph`    | The compiled modules, providers, controllers, routes, and gateways                                         |
| `/__devtools/routes`   | Compiled route plans and callback routes that boot recorded                                                |
| `/__devtools/flow`     | The stages and filters for each recorded route                                                             |
| `/__devtools/aot`      | The ahead-of-time build verdict when the record includes one                                               |
| `/__devtools/logs`     | The bounded log stream, read from a cursor when a recordable logger is available. Returns `404` otherwise. |
| `/__devtools/requests` | The bounded request history, read from a cursor                                                            |

Every endpoint is a `GET`. An unknown path or another HTTP method sent through
the router returns `404`. A direct call to `handleDevtoolsRequest` with another
HTTP method returns `405`.

## Options

Configure access and capture before mounting the surface. Without an
`authorize` predicate, Devtools allows requests that reach the controller.
Request capture can include headers and body text, so limit what you keep to
what you need for investigation.

| Option      | Effect                                                                                                                                                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`   | Mounts the surface when true.                                                                                                                                                    |
| `authorize` | Runs before each endpoint handler. Returning `false` produces `401` with `cache-control: no-store`.                                                                              |
| `logger`    | Pass the same logger object you gave the factory to select it explicitly. Omitting this option uses an observed system logger when available. Set `false` to disable the stream. |
| `capture`   | Controls `enabled`, `headers`, `body`, `bodyLimit`, and header names to `redact`. Set `false` to keep `/requests` available with an empty history.                               |

## How it is neutral

The HTTP surface is a controller. A `RequestLifecycleHook` uses `onRequest`,
`onResponse`, and `onError` to record requests. The platform publishes a shared
boot record with compiled route plans, callback routes, global enhancers,
interceptor halves, and gateway plans. The diagnostics read that record.

The same registration works on Elysia, Hono, H3, and the serverless Web Fetch
handler. Node and Deno declare the `http` capability the registration
requires, so the same neutral registration boots there too; the platform
parity test does not cover them yet. The platform parity test checks
statuses, the contract version, the route list, the HTML page, and unknown
paths on each platform it covers. The plugin standard guard
checks that the package imports no platform runtime. [Platform parity](../platforms/platform-parity.md)

## Documented degradations

- `/flow` lists compiled validation, guards, interceptor halves, binding,
  handler, and filters. Native hooks supplied by a plugin, including `derive`,
  `resolve`, `transform`, `beforeHandle`, and `afterHandle`, are outside the
  boot record.
- `/routes` and `/flow` cover compiled plans and recorded callback routes.
  Routes attached directly to the native application are outside that record.
- The request history stores captured bodies as received text. The module's
  lifecycle hook supplies no `store` or request-scoped `state` snapshots.
- Failure records use the response's available error message or the platform's
  mapped exception message when available. Otherwise the entry reports the
  status.
- Use one registration per application. Enabled registrations share a fixed
  module identity. Importing two raises `DUPLICATE_MODULE`.

Devtools requires the platform's `http` capability. A platform without it
refuses the registration with `UNSUPPORTED_PLATFORM_FEATURE`.

## Verification

```bash
bun test packages/devtools
bunx --bun vp test packages/devtools/test
bun run --cwd examples/devtools test
```

The Bun lane boots applications and drives requests through `application.handle`.
The Vite+ lane checks the published types.

## Related

- [Package README](../../packages/devtools/README.md)
- [Devtools chapter](../learn/14-devtools.md)
- [Platform parity](../platforms/platform-parity.md)
- [Plugin package authoring](../tooling/plugin-packages.md)
