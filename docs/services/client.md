# Typed Client

Call an application's routes from a typed client that works identically on
Elysia, Hono, and H3. `@aponiajs/client` reads the route map `aponia build`
writes to `src/routes.generated.ts`, so a wrong method, path, or parameter is
a TypeScript error on every platform, with no `@elysia/eden` dependency. This
page is the how-to; the package README is the reference for every export.

## What the client is not

The client is not a module registration and not a server feature. It is a
leaf for applications: it depends only on `@aponiajs/common`, no framework
package imports it, and it never runs a route — it only calls the ones the
application serves. Eden Treaty types from the Elysia application itself and
can only ever run on Elysia; this client types from the generated route map
instead, which is platform-neutral. [Eden Treaty](../platforms/eden-treaty.md)

## Generate the route map

Install the CLI once, then build the application:

```bash
bun add --global @aponiajs/cli
aponia build
```

That writes `src/routes.generated.ts` beside the invokers and the
descriptors: a frozen `routeMapArtifact` holding every route the build could
lower, with the schema values the client reads back. Commit it with the
application. A controller the build could not lower is recorded in
`declined` with the reason, and keeps answering through the application's own
routes — the map simply cannot name it.

A generated module can only name what the controller's file can name. A
schema the file neither imports nor exports — a module-local `const` the
route decorator reads — declines the whole controller. Export the schema, in
a shared `models/` or `<resource>.schemas.ts` file, and the build lowers it.
A controller carrying `@Serialize()`, `@Version()`, `@Sse()`, or
`@Deprecated()` is declined by the analysis itself, because the descriptors
do not carry those yet.

## Create a client

```bash
bun add @aponiajs/client
```

```ts
import { AponiaFactory } from "@aponiajs/platform-hono";
import { AppModule } from "./app.module.ts";
import { createClient } from "@aponiajs/client";
import { routeMapArtifact } from "./routes.generated.ts";

const application = await AponiaFactory.create(AppModule);
const client = createClient(routeMapArtifact, "http://localhost:3000", {
  application,
});

const users = await client.users.get();
const one = await client.users({ id: 2 }).get();
const created = await client.users.post({ name: "Ada Lovelace" });
```

A static segment is a property; a `:param` segment is a call taking the
params object; the leaf is an object keyed by the lowercase method. A route
with a `body` schema takes `(body, options?)`, one without takes
`(options?)`. The answer is a `ClientResult`: `status`, `data` on a 2xx
response, `error` otherwise, and the response `headers`. Data is never
present beside an error.

The response type comes from the route's `response` schema, or the union of
a status map's outputs; a route with no response schema answers `unknown`,
because the client cannot know what the handler returns. Query and header
schemas type the `query` and `headers` options the same way.

## Freshness at boot

A stale route map — one written before the routes changed — must fail loudly
at boot, never silently 404. Passing the booted application makes
`createClient` refuse a map whose framework stamp differs from the running
release, a map missing a route the application serves, and a map naming a
route the application no longer serves, with `StaleRouteMapError` (code
`STALE_ROUTE_MAP`) naming the reason. Without the application, only the
framework stamp is checked. Run `aponia build` again after the routes
change.

## Prefixes and a custom fetch

```ts
const client = createClient(routeMapArtifact, "http://localhost:3000", {
  prefix: "/api",
  headers: { Authorization: "Bearer <token>" },
  fetch: customFetch,
});
```

`prefix` is prepended to every request and stripped from live routes before
the freshness comparison. `headers` apply to every call and merge with
per-call headers. `fetch` defaults to the global `fetch`; in a test, pass a
function that calls `application.handle(new Request(...))` so no port opens.

## Failure behavior

- `StaleRouteMapError` (`STALE_ROUTE_MAP`): the map predates the
  application. `details.reason` is `"framework"`, `"missing-route"`, or
  `"unknown-route"`, with the map's framework stamp, the running framework,
  and the method, path, and controller when a route is the cause.
- `ClientRouteError` (`UNKNOWN_CLIENT_ROUTE`): a call names a method the map
  has no route for. A typed call cannot reach it; an untyped one can.
- A non-2xx response is not thrown: the result carries it as `error` with
  `data: null`, so a `422` from a validation failure reads as an answer, not
  an exception.

Both errors are plain `Error` subclasses, not `AponiaError`: the client runs
outside the framework's boot, and a stale map is a caller failure — the map
was not regenerated after the routes changed.

## Verify it

```bash
bun run test:examples
```

The `eden-treaty`, `eden-treaty-hono`, and `eden-treaty-h3` examples run the
same five treaty cases on all three platforms. The reference example's five
routes are covered by `packages/client/test/reference-coverage.conformance.ts`.

## Links

- [Package README](../../packages/client/README.md)
- [Platform parity](../platforms/platform-parity.md)
- [Published packages](../reference/packages.md)
