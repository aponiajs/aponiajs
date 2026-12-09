# GraphQL

Add a GraphQL endpoint when clients need to query selected fields from services
in your AponiaJS application. `@aponiajs/graphql` mounts a GraphQL Yoga handler
on a validated path and gives the schema factory access to injected providers.
Yoga owns schema execution, response errors, and GraphiQL.

## Use it

Install the endpoint package, its GraphQL peer, and Zod for the configuration
schema used below.

```bash
bun add @aponiajs/graphql graphql zod
```

Define the path configuration shown in the next section in `src/config.ts`.
Export your resolver's dependencies from a feature module and list that module
in `GraphQLModule.forRoot({ imports })`. The factory runs during startup and
receives the providers named in `inject`. A resolver can close over those
providers.

```ts
import { Injectable, Module } from "@aponiajs/common";
import { GraphQLModule } from "@aponiajs/graphql";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { GraphQLConfig } from "./config.ts";

@Injectable()
class UserService {
  all(): readonly string[] {
    return ["ada"];
  }
}

@Module({ providers: [UserService], exports: [UserService] })
class UsersModule {}

const graphql = GraphQLModule.forRoot({
  configuration: GraphQLConfig,
  imports: [UsersModule],
  inject: [UserService],
  useFactory: (users) => ({
    typeDefs: `type Query { users: [String] }`,
    resolvers: { Query: { users: () => users.all() } },
  }),
});

@Module({ imports: [graphql] })
export class AppModule {}

const application = await AponiaFactory.create(AppModule);
await application.listen(Number(Bun.env.PORT ?? 3000));
```

Save the application above as `src/main.ts`. With the default configuration,
start it with `bun run src/main.ts` and query the endpoint.

```bash
curl http://localhost:3000/graphql \
  -H 'Content-Type: application/json' \
  -d '{"query":"{ users }"}'
```

The request returns `200` with `{"data":{"users":["ada"]}}`. The resolver reads
the list from the injected `UserService`. You can also return a prebuilt schema
from `useFactory` as `{ schema }`.

## The validated configuration

Set `GRAPHQL_PATH` to change where clients send queries. Declare it once and
let the module use the same value for the request policy and Yoga's endpoint.
Save this declaration as `src/config.ts` for the example above.

```ts
import { defineConfiguration } from "@aponiajs/common";
import { z } from "zod";

export const GraphQLConfig = defineConfiguration(
  z
    .object({ GRAPHQL_PATH: z.string().startsWith("/").default("/graphql") })
    .transform(({ GRAPHQL_PATH }) => ({ path: GRAPHQL_PATH })),
  "graphql.config",
);
```

The module provides and exports the validated `GraphQLConfig` token. Pass a
literal `source` to `forRoot` when a test needs an input other than the process
environment. [Configuration](../build/configuration.md)

## Endpoint precedence

The `HttpPolicy` checks the declared path for every HTTP method before
controller routing. If a controller shares the path, the policy gets the
request first and the router raises no `DUPLICATE_ROUTE`. The endpoint requires
`http` and `streaming`. A platform missing either capability raises
`UNSUPPORTED_PLATFORM_FEATURE` at boot. Declare a guard, interceptor, or
exception filter in the registration (`guards`, `interceptors`, `filters`) to
run it on the endpoint: a declared guard runs before Yoga, a declared
interceptor runs around it, and a declared filter answers a failure of the
execution itself. Controller guards, interceptors, and exception filters — and
global `APP_GUARD`, `APP_INTERCEPTOR`, and `APP_FILTER` registrations — run
only when the router dispatches to a controller. [Platform parity](../platforms/platform-parity.md)

## Introspection and GraphiQL in production

Introspection and GraphiQL are enabled unless the application is running in
production, where both are disabled: introspection hands any caller the full
shape of the API, and GraphiQL is a developer tool that also runs
introspection queries against the live schema. A disabled introspection query
is answered with a GraphQL validation error (`GRAPHQL_VALIDATION_FAILED`) and
no schema data, and a GraphiQL request is declined with `406`. An explicit
`introspection` or `graphiql` option overrides the production default either
way, and `production` defaults to `process.env.NODE_ENV === "production"`.
`__typename` is not introspection and keeps working in production.
[Package README](../../packages/graphql/README.md)

## One registration per application

Use one registration with one endpoint path. The `key` defaults to `"graphql"`.
Registrations with the same key raise `DUPLICATE_MODULE`. Distinct keys
contribute separate policies and the first matching policy answers. Reading a
configuration token exported by both registrations raises `AMBIGUOUS_PROVIDER`.

An import of this dynamic registration causes `aponia build` to decline
ahead-of-time lowering for the importing module. The application lowers the
root from its decorators at startup and serves the endpoint. [Build](../tooling/cli.md#build)

## Errors

A rejected configuration value raises `INVALID_CONFIGURATION_VALUE` with
`{ configuration, issues }`. The issue list includes every invalid field the
schema reports. When a resolver fails, Yoga can return `200` with partial
`data` and an `errors` entry. The default Yoga error masking keeps unexpected
exception messages and stacks out of that response.

## Verification

```bash
bun test packages/graphql
bun run test:vite-plus
bun run check
```

[Package README](../../packages/graphql/README.md) ·
[Platform parity](../platforms/platform-parity.md)
