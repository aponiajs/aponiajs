# @aponiajs/client

```bash
bun add @aponiajs/client@alpha
```

The Eden-style typed client for an Aponia application — one client that works
identically on Elysia, Hono, and H3. Calling a route with a wrong method, a
wrong path, or a wrong parameter is a TypeScript error on all three platforms.

## Use it

### Generate the route map

`aponia build` writes the route map beside the invokers and the descriptors:

```bash
bun add --global @aponiajs/cli@alpha
aponia build
```

That produces `src/routes.generated.ts`, a frozen `routeMapArtifact` holding
every route the build could lower from the application's controllers, with the
schema values the client reads back. Commit it with the application: the
client imports it, and the freshness check compares it with the application
that serves.

### Create a client

```ts
import { createClient } from "@aponiajs/client";
import { routeMapArtifact } from "./routes.generated.ts";

const client = createClient(routeMapArtifact, "http://localhost:3000");

const users = await client.users.get();
const one = await client.users({ id: 2 }).get();
const created = await client.users.post({ name: "Ada Lovelace" });
```

A static segment is a property; a `:param` segment is a call taking the
params object; the leaf is an object keyed by the lowercase method. A route
with a `body` schema takes `(body, options?)`, one without takes
`(options?)` — the same shape for every method. The answer is a
`ClientResult`: `status`, `data` on a 2xx response, `error` otherwise, and the
response `headers`. Data is never present beside an error.

```ts
const result = await client.users.get();
if (result.status === 200) {
  console.log(result.data); // typed from the route's response schema
} else {
  console.error(result.error);
}
```

Wrong calls are TypeScript errors, not runtime surprises:

```ts
// @ts-expect-error There is no DELETE on /users
void client.users.delete();
// @ts-expect-error Path param must be a number or string, not boolean
void client.users({ id: true }).get();
// @ts-expect-error Name must be a string, not a number
void client.users.post({ name: 123 });
```

### Pass the application for the freshness check

A stale route map — one written before the routes changed — must fail loudly
at boot, never silently 404. Pass the booted application and the client
refuses a map whose framework stamp differs from the running release, a map
missing a route the application serves, and a map naming a route the
application no longer serves:

```ts
import { AponiaFactory } from "@aponiajs/platform-hono";
import { AppModule } from "./app.module.ts";
import { createClient } from "@aponiajs/client";
import { routeMapArtifact } from "./routes.generated.ts";

const application = await AponiaFactory.create(AppModule);
const client = createClient(routeMapArtifact, "http://localhost:3000", {
  application,
});
```

The check reads the application's boot diagnostics, which every platform
provides. A controller the build declined is excused exactly by name: it
keeps answering through the application's own routes, and the map simply
cannot name it. Without the application, only the framework stamp is
checked.

### Prefixes and a custom fetch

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
function that calls `application.handle(new Request(...))` so no port opens:

```ts
const client = createClient(routeMapArtifact, "http://localhost", {
  application,
  fetch: async (url, init) => {
    const target = typeof url === "string" ? url : url.href;
    return application.handle(new Request(target, init));
  },
});
```

## How the types are built

The treaty is a fold over the map's routes tuple. Each route contributes its
path segments: a static segment is a property, a `:param` segment is a call
whose argument is the params schema's output — or `{ name: string | number }`
when the route declares no params schema. Query and header schemas type the
`query` and `headers` options the same way. The response type comes from the
route's `response` schema, or the union of a status map's outputs; a route
with no response schema answers `unknown`, because the client cannot know
what the handler returns.

The map carries the schema _values_, not only their names: a zod schema, a
TypeBox schema, and a `@Validation()` model class all resolve to their output
type through `InferValidatorOutput` in `@aponiajs/common`. That is what makes
the same map type the client on every platform, where Eden Treaty can only
type from the Elysia application itself.

## What the map cannot name

A generated module can only name what the controller's file can name. A
schema the file neither imports nor exports — a module-local `const` the
route decorator reads — declines the whole controller, and the map records it
in `declined` with the reason. Export the schema (a shared `models/` or
`<resource>.schemas.ts` file, as `examples/reference` does) and the build
lowers the controller. Enhancers do not decline a controller: the map is
descriptive and never runs a route, so a guarded route is still named, and
the server still runs it with its guards.

A controller carrying `@Serialize()`, `@Version()`, `@Sse()`, or
`@Deprecated()` is declined by the analysis itself, because the descriptors
do not carry those yet; the route map follows the same rule.

## Errors

`StaleRouteMapError` (code `STALE_ROUTE_MAP`) when the map is stale: the
`details` name the `reason` (`"framework"`, `"missing-route"`, or
`"unknown-route"`), the map's framework stamp, the running framework, and the
method, path, and controller when a route is the cause. `ClientRouteError`
(code `UNKNOWN_CLIENT_ROUTE`) when a call names a method the map has no route
for — which a typed call cannot reach, but an untyped one can.

Both are plain `Error` subclasses, not `AponiaError`: the client runs
outside the framework's boot, and a stale map is a caller failure — the map
was not regenerated after the routes changed — not a framework failure in the
closed `AponiaErrorCode` union.

## Size

The client is a leaf: it depends only on `@aponiajs/common`, and no
framework package imports it — it is for applications, not for the framework.
The measured bundle is **2,190 B min+gz** (`dist/index.mjs`, 5,213 B
minified, `@aponiajs/common` external). The D-15 budgets (kernel 2 kB,
per-family 1 kB min+gz) apply to the framework kernel and families; the
client is a complete package rather than a kernel family, and it stays lean
by the same rule: one transport, no platform adapter, no Eden dependency.

## Links

- [Client how-to](../../docs/services/client.md)
- [Platform parity](../../docs/platforms/platform-parity.md)
- [Published packages](../../docs/reference/packages.md)
