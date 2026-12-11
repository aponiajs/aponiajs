# 14 · Devtools

**Use when:** you need to inspect the module graph or route plans of the application you are running.

When a route behaves differently than expected, inspect the module graph and route plans the application is actually serving. Devtools exposes those records and request handling stages through a read-only page and HTTP endpoints.

The [generated Bun starter](./02-install-and-generate.md) already registers Devtools. Start it with `APONIA_DEVTOOLS=true bun run dev` to enable that registration. If your application was created without Devtools, install it with `bun add @aponiajs/devtools` and add the following registration to your root module's `imports`. Start that application with `NODE_ENV=development` to enable it.

```ts
import { Module } from "@aponiajs/common";
import { DevtoolsModule } from "@aponiajs/devtools";

@Module({
  imports: [DevtoolsModule.forRoot({ enabled: Bun.env.NODE_ENV === "development" })],
})
export class AppModule {}
```

With `enabled: true`, `DevtoolsModule.forRoot()` registers a controller under `/__devtools` on the application's existing address. With `enabled: false`, a request to that path returns `404` when no other route claims it. The registration reads the platform's shared boot record and works on Elysia, Hono, H3, and the serverless Web Fetch handler. The module's `authorize` option controls access, and `capture` controls which request data it records.

Open `/__devtools` on the running application. Start with the route list to verify the method and path. Then inspect the flow for that route to see the order of its compiled stages. Each endpoint below accepts `GET`.

| Path                   | What to inspect                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------ |
| `/__devtools/meta`     | Contract version, framework release, and artifact stamps.                            |
| `/__devtools/graph`    | Compiled modules, providers, controllers, routes, and gateways.                      |
| `/__devtools/routes`   | Compiled route plans and controller callback routes recorded at boot.                |
| `/__devtools/flow`     | A route's validation, guards, interceptors, parameter binding, handler, and filters. |
| `/__devtools/aot`      | The ahead-of-time build verdict, when available.                                     |
| `/__devtools/logs`     | Log entries since a cursor, when registration supplies the application's logger.     |
| `/__devtools/requests` | Captured request records since a cursor.                                             |

The flow describes the compiled route plan. A plugin's own `derive` and native `beforeHandle` hooks are outside that record. Routes registered directly on the native application are outside both the route list and the flow.

Run `bun run example:devtools` from the repository root and open `http://localhost:3110/__devtools`. The example sends startup logs to the same logger it gives the module. For authorization, request capture, and endpoint payloads, see the [Devtools guide](../services/devtools.md) and the [package README](../../packages/devtools/README.md).

**Previous** [13 · Native plugins](./13-native-plugins.md) · **Next** [15 · Testing](./15-testing.md)
