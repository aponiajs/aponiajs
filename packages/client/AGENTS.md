# @aponiajs/client — Agent Guide

Read the [repository guide](../../AGENTS.md) first. This file covers only what is
specific to this package.

## What this package owns

The Eden-style typed client for an Aponia application, working identically on
Elysia, Hono, and H3. `createClient` reads the route map `aponia build` writes
to `src/routes.generated.ts` and folds it into a call tree, so a wrong method,
path, or parameter is a TypeScript error on every platform. It is a leaf:
it depends only on `@aponiajs/common`, and no framework package imports it —
it is for applications, not for the framework.

| Domain                           | Owns                                                                      |
| -------------------------------- | ------------------------------------------------------------------------- |
| `client.ts`                      | `createClient`, the freshness gate before the treaty is returned          |
| `route-map.ts`                   | The map artifact shape, the boot-diagnostics reader, the freshness check  |
| `interfaces/treaty.interface.ts` | The type-level fold from the map's routes tuple to the call tree          |
| `transports/`                    | The `fetch` transport: the lazy proxy, request building, response parsing |
| `errors/`                        | `StaleRouteMapError` and `ClientRouteError`, plain `Error` subclasses     |

`src/index.ts` is the only public barrel.

## Invariants

- **The client never depends on `@elysia/eden`.** The treaty is typed from
  the generated route map, which is platform-neutral, not from the Elysia
  application. That is the whole point of the package: Eden Treaty types from
  the Elysia application itself and can only ever run on Elysia. A transport
  for Elysia's native treaty is deliberately not here; the `fetch` transport
  answers identically on all three platforms, and the e2e suites prove it.
- **The map is descriptive, never executable.** The client never runs a route,
  so enhancers do not decline a controller: a guarded route is still named in
  the map, and the server still runs it with its guards. What declines a
  controller is only what a generated module cannot name — an unreadable
  route, an unreadable schema, or a schema slot reading a name the file
  neither imports nor exports — plus the analysis's own unreadable rules for
  `@Serialize()`, `@Version()`, `@Sse()`, and `@Deprecated()`.
- **The generated artifact carries `as const` inside every `Object.freeze`.**
  Without the inner `as const`, `Object.freeze` widens `method: "GET"` to
  `string` and the routes array is `readonly Entry[]` rather than a tuple, so
  the treaty fold recurses infinitely and resolves to `{}`. The emitter
  writes `Object.freeze({...} as const)` on each route entry, on the routes
  array, on the declined array, and on the outer object. `route-map.spec.ts`
  in the CLI pins the shape; do not simplify it.
- **A stale map fails loudly at boot, never silently 404s.** `createClient`
  runs `assertRouteMapFresh` before returning the treaty: the framework stamp
  always, and the two-sided live check when the application is passed — every
  map route must be served, every live route must be in the map or under a
  controller the build declined by name. The live routes come from the
  application's boot diagnostics (`BOOT_DIAGNOSTICS` from `@aponiajs/common`),
  which every platform provides; the Elysia-only native-application
  diagnostics are not the seam, because they do not exist on Hono or H3.
- **Live paths are recorded without the prefix.** The diagnostics carry the
  plan path before prefix mounting, so the freshness check strips the
  configured prefix from live paths before comparing, and accepts both
  `"/api"` and `"api"` spellings.
- **The client's errors are plain `Error` subclasses, not `AponiaError`.**
  The client runs outside the framework's boot, and a stale map is a caller
  failure — the map was not regenerated after the routes changed — not a
  framework failure in the closed `AponiaErrorCode` union. `StaleRouteMapError`
  carries `code: "STALE_ROUTE_MAP"` and frozen `details` naming the reason
  (`"framework"`, `"missing-route"`, or `"unknown-route"`); `ClientRouteError`
  carries `code: "UNKNOWN_CLIENT_ROUTE"`.
- **`ClientFetch` is a structural type, not `typeof fetch`.** Bun's `fetch`
  carries extra members such as `preconnect`, so a parameter typed
  `typeof fetch` rejects the global fetch under `vp check`. The structural
  type is the input/init/response shape the transport actually calls.
- **A route with a `body` slot takes `(body, options?)`, one without takes
  `(options?)` — uniformly across methods.** The shape does not vary by
  method: a `GET` with a body schema takes a body, a `POST` without one does
  not. Query serialization repeats a key for arrays, skips `undefined`, and
  JSON-encodes nested values. A JSON body sets
  `Content-Type: application/json`. A response is parsed as JSON when the
  content-type claims JSON (falling back to text on parse failure), as text
  otherwise, and an empty body is `null`. A 2xx response carries `data`, any
  other status carries `error`, never both.
- **Static segments never match a `:param` template segment.** The transport
  resolves accumulated parts against the map by linear scan, and a static part
  only matches a literal segment, so `/users/audit` and `/users/:id` never
  collide. Calling a node where no param follows throws a plain `Error`
  naming the path; calling a method the map lacks throws `ClientRouteError`.
- **The dependency direction is one-way, and it is guarded.** No framework
  package imports `@aponiajs/client`. A package's test may boot an example
  application and read its generated route map — `src/client.spec.ts`,
  `src/route-map.spec.ts`, and `test/client.conformance.ts` boot
  `examples/eden-treaty` and read its map — but framework source never
  imports an example. The route map a test reads is the real artifact
  `aponia build` wrote, not a hand-written fixture, so a change to the
  generator that breaks the client fails this package's own tests.
- **A schema a route map names must live where the map can read it.** The
  route-map emitter copies schema slots verbatim and imports the names they
  read, so a schema that lives in a controller file beside Bun-only imports
  drags those into the Vite+ lane, which runs on Node. The reference example
  keeps its schemas in `src/users/users.schemas.ts`, a leaf module importing
  only `zod`, for exactly that reason; `test/reference-coverage.conformance.ts`
  proves all five of its routes type-check from the client.

## Tests

`src/**/*.spec.ts` under Bun, `test/*.conformance.ts` under Vite+. The Bun lane
owns the transport behavior (request shape, query serialization, headers,
error answers, static-vs-param disambiguation, the unknown-method throw) and
the freshness check (stamp mismatch, missing route, unknown route, declined
controller excused, prefix stripping, a tampered map refused against a booted
application), including the three-platform end-to-end through the generated
route map. The Vite+ lane owns the treaty contract: the `Expect<Equals<...>>`
assertions on the tree shape and response data types, the `@ts-expect-error`
invalid calls, and the three-platform e2e through `application.handle` — it
must not call `listen()`, because the lane runs on Node, where Elysia 2 has no
adapter. `test/reference-coverage.conformance.ts` proves the
`examples/reference` coverage: five routes, five type-checked calls, zero
declined. No case asserts on a message string; errors are asserted by code and
by frozen `details`.
