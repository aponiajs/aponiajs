# Eden Treaty Example (Hono)

This example demonstrates end-to-end type safety between backend and frontend
on Hono, using the same application as `examples/eden-treaty` — the same
controllers, the same schemas, the same treaty calls — with
`@aponiajs/client` in place of Elysia's Eden Treaty.

## Key Features

- **One typed client for every platform**: `createClient` reads the route map
  `aponia build` writes to `src/routes.generated.ts`, so the treaty is
  `client.users.get()`, `client.users({ id: 2 }).get()`, and
  `client.users.post({ name: "Ada" })` with no `@elysia/eden` dependency.
- **Pure Schemas with Zero Wrappers**: Uses `z.object(...)` and `t.Object(...)` directly without needing `createDto` or any wrappers.
- **Direct Decorator Integration**: Validation schemas can be declared **inline** directly in decorators or imported as shared schema constants.
- **Standard Application Lifecycle**: The application bootstraps using the canonical `bootstrap()` function and `AponiaFactory.create(AppModule)` matching all other framework applications.
- **Freshness at boot**: The client is created with the booted application, so
  a route map that predates the application is refused with a named error
  instead of answering calls with a 404.

## How the client differs from Eden Treaty

Eden Treaty types the client from the Elysia application itself, so it only
ever runs on Elysia. This example types the client from the generated route
map instead, which is platform-neutral: the same map, the same calls, and the
same answers on Elysia, Hono, and H3. The three e2e suites assert exactly
that — the same five cases pass on all three platforms.

The `elysia` dependency stays because one response schema is written inline
with Elysia's `t` builder, as in the Elysia example; the platform reads it
through the neutral validator contract, and the example keeps the Elysia
example's source verbatim so the treaty comparison is exact.

## Run

Start the server:

```bash
bun run start
```

Run in watch mode:

```bash
bun run dev
```

Run end-to-end tests:

```bash
bun test
```
