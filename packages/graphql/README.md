# @aponiajs/graphql

```bash
bun add @aponiajs/graphql
```

Serve a GraphQL endpoint for an Aponia application, with the mount path read
from a validated configuration.

## Use it

### Register the module

`GraphQLModule.forRoot` returns the `DynamicModule` an `imports` entry accepts.
The registration is a node in the module graph, so the endpoint is initialized in
the same boot as the application's controllers:

```ts
import { Module } from "@aponiajs/common";
import { GraphQLModule } from "@aponiajs/graphql";
import { GraphQLConfig } from "./graphql.config.ts";

const graphql = GraphQLModule.forRoot({
  configuration: GraphQLConfig,
  useFactory: () => ({
    typeDefs: `type Query { hello: String }`,
    resolvers: { Query: { hello: () => "world" } },
  }),
});

@Module({ imports: [graphql] })
export class AppModule {}
```

A factory with no `inject` receives nothing and returns a schema fixed in
source. The next section adds a service.

### Use it in a resolver

This package exports no `@Resolver` or `@Query` decorator: a resolver is the
`resolvers` map GraphQL Yoga executes, built in `useFactory`. The factory runs
once per boot, after the providers it names exist, so each field closes over a
service the container constructed rather than a module-level constant:

```ts
import { Injectable, Module } from "@aponiajs/common";
import { GraphQLModule } from "@aponiajs/graphql";
import { GraphQLConfig } from "./graphql.config.ts";

@Injectable()
export class UserService {
  all(): readonly string[] {
    return ["ada", "grace"];
  }
}

@Module({ providers: [UserService], exports: [UserService] })
export class UsersModule {}

const graphql = GraphQLModule.forRoot({
  configuration: GraphQLConfig,
  imports: [UsersModule],
  inject: [UserService],
  useFactory: (users: UserService) => ({
    typeDefs: `type Query { users: [String!]! }`,
    resolvers: {
      Query: {
        users: (): readonly string[] => users.all(),
      },
    },
  }),
});
```

`imports` lists the module whose export the factory injects; a service a resolver
uses has to be exported by a module listed there. The same list is what a
guard declared in `guards` is resolved against:

```ts
const graphql = GraphQLModule.forRoot({
  configuration: GraphQLConfig,
  imports: [AuthModule],
  guards: [AuthGuard],
  useFactory: () => ({ typeDefs, resolvers }),
});
```

`AuthGuard` has to be exported by `AuthModule` for the token to resolve; a
guard no module provides fails the boot with `MISSING_PROVIDER`.

### Call the endpoint

The endpoint answers the path the configuration states, `/graphql` by default.
With the resolver above:

```ts
const response = await application.handle(new Request("http://localhost/graphql?query={users}"));

response.status; // 200
await response.json(); // { data: { users: ["ada", "grace"] } }
```

`POST /graphql` with `{ "query": "{ users }" }` answers the same body. A
`GRAPHQL_PATH` of `/gql` moves the endpoint: `GET /gql` answers, and `/graphql`
is not mounted. A resolver that throws still answers `200`, with partial `data`
and a masked GraphQL `errors` entry; see the section below.

### Async registration

`GraphQLModule` exports `forRoot`, plus the deprecated `register` alias, and no
`forRootAsync` or `registerAsync`. Neither input a registration takes is
asynchronous: the mount path is a validated configuration the boot resolves and
exports, and the schema options are a plain value built synchronously in
`useFactory` after the providers it injects exist. There is nothing for an async
factory to await that `useFactory` does not already receive.

## Bootstrap

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule);
await application.listen(Number(Bun.env.PORT ?? 3000));
```

## Declaring an endpoint

`GraphQLModule.forRoot` returns a `DynamicModule`, which is what an `imports`
entry accepts:

```ts
import { Module } from "@aponiajs/common";
import { GraphQLModule } from "@aponiajs/graphql";
import { GraphQLConfig } from "./config.ts";
import { UserService } from "./users.service.ts";

const graphql = GraphQLModule.forRoot({
  configuration: GraphQLConfig,
  inject: [UserService],
  useFactory: (users) => ({
    typeDefs: `type Query { users: [String] }`,
    resolvers: { Query: { users: () => users.all() } },
  }),
});

@Module({ imports: [graphql] })
export class AppModule {}
```

`key` names the module's identity and defaults to `"graphql"`. Two registrations
that share one key are one module identity, which the graph refuses as
`DUPLICATE_MODULE` rather than mounting one and dropping the other.

A factory that names no `inject` receives nothing and returns a schema fixed in
source. A factory that returns `{ schema }` serves a prebuilt `GraphQLSchema`
unchanged. `imports` lists the modules whose exports the factory may inject: a
provider the factory names in `inject` is resolved against the module that
declares the registration, so a service a resolver uses has to be exported by a
module listed there.

## The validated configuration

The mount path comes from a configuration the application declares and the
module validates, not from a runtime's defaults:

```ts
import { defineConfiguration } from "@aponiajs/common";
import { z } from "zod";

export const GraphQLConfig = defineConfiguration(
  z
    .object({ GRAPHQL_PATH: z.string().min(1).default("/graphql") })
    .transform(({ GRAPHQL_PATH }) => ({ path: GRAPHQL_PATH })),
  "graphql.config",
);
```

| Field  | Required | Default    | Refused when                              |
| ------ | -------- | ---------- | ----------------------------------------- |
| `path` | yes      | `/graphql` | not a non-empty string beginning with `/` |

`GraphQLModule.forRoot` provides this token itself, from `process.env`, and
exports it, so the application reads the same validated value back:

```ts
const application = await AponiaFactory.create(AppModule);

application.get(GraphQLConfig); // the value the endpoint was built from
```

`source` overrides what the schema validates — a literal record instead of the
environment — which is what a test passes.

## The path pair

A raw yoga server needs the mount path stated as `graphqlEndpoint`; the
route, and yoga's `graphqlEndpoint` decides which requests the yoga handler
answers. The two default independently to `/graphql`, so an application that
sets one and not the other gets a route that answers `404` for every request.
Measured through `application.handle`, with only `path` set to `/gql`:

| Request        | Answer                                    |
| -------------- | ----------------------------------------- |
| `GET /gql`     | `404`, with an empty body                 |
| `GET /graphql` | `404`, because the route moved without it |

This package states the endpoint once, as `path`, and the module sets both
fields from it. Measured with `path: "/gql"` through the module:

| Request        | Answer                                              |
| -------------- | --------------------------------------------------- |
| `GET /gql`     | `200`, `{ "data": { ... } }`, plus `POST /gql`      |
| `GET /graphql` | `404`, because the default is not mounted beside it |

## What the endpoint answers

Measured through `application.handle`, with `path: "/graphql"` and a resolver
returning `"world"` for `hello`:

| Request                          | Answer                                                                                                                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /graphql?query={hello}`     | `200`, `{ "data": { "hello": "world" } }`                                                                                                                                                              |
| `POST /graphql` with `{ query }` | `200`, `{ "data": { "hello": "world" } }`                                                                                                                                                              |
| a resolver that throws           | `200`, with `data: { hello: null }` and one entry in `errors` whose `message` is masked (`"Unexpected error."`), whose `path` is `["hello"]`, and which carries neither the thrown message nor a stack |

A resolver failure is therefore a GraphQL error, not an HTTP one: the status
stays `200` and the partial data stays in the body.

## What reaches the endpoint

The endpoint is a request policy, not a mounted route. Enhancers reach it
only when the registration declares them, and a global `APP_GUARD`,
`APP_INTERCEPTOR`, or `APP_FILTER` does not reach it — only what the
registration lists in `guards`, `interceptors`, or `filters` does. All three
are measured:

- **A guard listed in `guards` runs before Yoga**, in declaration order, on
  the same `ExecutionContext` shape a route's guards receive: any falsy
  answer refuses with `403` Problem Details, a thrown `HttpError` answers
  with its own response (notably `401`), and a guard that writes `user` onto
  the request context has that user merged into the context Yoga hands the
  resolvers. A guard token is resolved against the module that declares the
  plugin, so it has to be exported by a module listed in `imports`; a token
  no module provides fails the boot with `MISSING_PROVIDER` rather than
  leaving the endpoint unguarded. An endpoint with no `guards` answers
  unguarded, and an application that needs authorization beyond a guard
  enforces it inside its resolvers.
- **An interceptor listed in `interceptors` runs around Yoga**, on the same
  `ExecutionContext`: `interceptBefore` in declaration order before Yoga,
  `interceptAfter` in reverse declaration order on the parsed JSON result of
  the GraphQL execution — the value the handler returned, exactly as a
  route's `interceptAfter` receives it. A returned value replaces the result;
  `undefined` keeps it; a `Response` is answered as-is. A response that is
  not JSON — the GraphiQL page, a Server-Sent Events stream — passes through
  untouched, because there is no handler result to transform. An interceptor
  token is resolved against the module that declares the plugin, so it has to
  be exported by a module listed in `imports`; a token no module provides
  fails the boot with `MISSING_PROVIDER`.
- **A filter listed in `filters` answers a failure of the execution
  itself** — an interceptor that throws, or Yoga failing to run at all — in
  declaration order, on the same `ArgumentsHost` shape a route's filters
  receive, and only when the thrown value matches the types its `@Catch()`
  declares (a filter with no `@Catch()` arguments answers anything). The
  first filter that answers wins: a `Response` is answered as-is, any other
  value is answered as a JSON body with status `200`, and `undefined` or
  `null` declines, leaving the decision to the next filter. A filter that
  throws declines as well. What no filter answers falls through to the
  default mapping: an `HttpError` or `HttpException` answers with its own
  response, and anything else answers `500` Problem Details without leaking
  its message. A resolver that throws does not reach these filters: Yoga
  catches a resolver failure and answers it as a GraphQL `errors` entry with
  status `200`, so there is no thrown value for a filter to answer. Guard
  failures keep their own handling above and do not reach the filters. A
  filter token is resolved against the module that declares the plugin, so it
  has to be exported by a module listed in `imports`; a token no module
  provides fails the boot with `MISSING_PROVIDER`.

```ts
import {
  Catch,
  HttpError,
  Injectable,
  Module,
  type ArgumentsHost,
  type ExceptionFilter,
  type ExecutionContext,
  type Interceptor,
} from "@aponiajs/common";

@Injectable()
class TimingInterceptor implements Interceptor {
  interceptAfter(_context: ExecutionContext, response: unknown): unknown {
    const body = response as { readonly data?: Record<string, unknown> };
    return { data: { ...body.data, timed: true } };
  }
}

@Catch(HttpError)
@Injectable()
class UnauthorizedFilter implements ExceptionFilter {
  catch(error: unknown, _host: ArgumentsHost): Response {
    return (error as HttpError).toResponse();
  }
}

@Module({
  providers: [TimingInterceptor, UnauthorizedFilter],
  exports: [TimingInterceptor, UnauthorizedFilter],
})
class EnhancerModule {}

GraphQLModule.register({
  configuration: GraphQLConfig,
  source: {},
  imports: [EnhancerModule],
  interceptors: [TimingInterceptor],
  filters: [UnauthorizedFilter],
  useFactory: () => ({ typeDefs, resolvers }),
});
```

`register` in that example is the deprecated alias of `forRoot`, retained for
the beta line; new code registers with `GraphQLModule.forRoot`.

- **A controller at the same method and path is reached only for paths the
  policy declines.** The policy answers the declared path before routing, so a
  controller at that path is shadowed without a `DUPLICATE_ROUTE`; the boot
  succeeds and the controller answers elsewhere. This controller is legal and
  boots, but never answers `GET /graphql`:

```ts
import { Controller, Get } from "@aponiajs/common";

@Controller("graphql")
export class GraphQLStatusController {
  @Get("/")
  status(): string {
    return "shadowed by the GraphQL policy";
  }
}
```

## Introspection and GraphiQL in production

Introspection and GraphiQL are enabled unless the application is running in
production, where both are disabled: introspection hands any caller the full
shape of the API, and GraphiQL is a developer tool that also runs
introspection queries against the live schema. All three measured through
`application.handle`:

| Registration                            | Introspection query                                                                | `GET` with `Accept: text/html` |
| --------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------ |
| `production: true`                      | `200`, a GraphQL validation error (`GRAPHQL_VALIDATION_FAILED`) and no schema data | `406`, no explorer             |
| `production: false`                     | `200`, the schema's types, including `Query`                                       | `200`, the GraphiQL page       |
| `production: true, introspection: true` | `200`, the schema's types                                                          | `406`, no explorer             |
| `production: true, graphiql: true`      | `200`, a validation error and no schema data                                       | `200`, the GraphiQL page       |
| `introspection: false, graphiql: false` | `200`, a validation error and no schema data                                       | `406`, no explorer             |

`production` defaults to `process.env.NODE_ENV === "production"`, so an
application deployed with that variable set gets the production defaults
without stating them. Set it explicitly when the environment variable does not
state the deployment — for example in a test that boots the production shape
without mutating the process environment. `__typename` is not introspection
and keeps working in production. The module's resolved values are
authoritative: a `graphiql` value passed through the schema options is
overridden by them.

## One registration per application

The endpoint is a request policy, so two registrations under distinct keys each
contribute one and the first matching policy answers. Two consequences, both
measured:

- **Two registrations under one key** are `DUPLICATE_MODULE`
  (`{"module":"GraphQLModule[graphql]"}`), whichever paths they declare.
- **Two registrations under distinct keys** each contribute a policy. Both
  modules export the same configuration token, so reading it back raises
  `AMBIGUOUS_PROVIDER` rather than picking a winner.

One registration per application is the supported shape.

## `aponia build`

A registration returns a `DynamicModule`, which is not a `@Module()` class that
`aponia build` can read from the project's own source, so **a module whose
`imports` name one is declined** — reported in the emitter's `declined` list,
with the artifact holding nothing for it.

The application is whole anyway: a boot handed an artifact with no declaration
for the root module it was given lowers that root from its decorators instead,
and the endpoint answers. What the decline costs is the lowering, not the
endpoint. `src/generated-descriptors.spec.ts` measures both halves.

No endpoint value can be exported beside the module: the policy is built from a
value the container resolves, so it exists only inside a boot. An application
that needs the compiled route table untouched by a registration mounts a raw
GraphQL plugin through `AponiaApplicationOptions.plugins` and gives up the
module and its validation to do it.

## Errors

A configuration this package refuses raises `AponiaError` with
`INVALID_CONFIGURATION_VALUE`, carrying `{ configuration, issues }`:

- when the schema rejects the value;
- when the value the schema produced is not an object with a usable `path`.

`INVALID_CONFIGURATION` covers a declaration that is not a Standard Schema, or
whose validation answers asynchronously, both of which
`provideConfiguration` already refuses for any configuration.

## Native escape hatch

The module above is the supported path. A raw GraphQL plugin remains available
when the module's validation, graph node, or configuration contract is not
wanted.

**This package serves no schema of its own.** Every field, every resolver
result, and every error shape is [GraphQL Yoga](https://the-guild.dev/graphql/yoga-server)'s,
which this package depends on directly. The schema is the application's —
`typeDefs` plus `resolvers`, or a prebuilt `GraphQLSchema` — built in the
module's factory, where a resolver can close over any provider the factory
injects. This package contributes two things:

- a module the endpoint is declared in, so the endpoint is a node in the
  compiled graph and is initialized in the boot's instance-loading pass;
- a validated configuration the mount path comes from, so a missing path or a
  relative one is a refused boot with a code and an issue list, rather than a
  route nobody answers.

**This is not a schema-first Aponia integration.** There is no decorator that
derives a schema from controllers, no code-first builder, and no mapping between
Aponia routes and GraphQL fields. A query is answered by the resolvers the
factory returned, and nothing else. An application that wants a raw Elysia mount
— a schema fixed in source and a path it sets itself — can install
[`@elysia/graphql-yoga`](https://www.npmjs.com/package/@elysia/graphql-yoga)
directly and mount it through `AponiaApplicationOptions.plugins`:

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { yoga } from "@elysia/graphql-yoga";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, {
  plugins: [yoga({ typeDefs, resolvers, path: "/gql", graphqlEndpoint: "/gql" })],
});
```

Note the pair: the raw plugin needs `path` **and** `graphqlEndpoint` set
together, which is the footgun this package closes.

## Requirements

The package depends on `@aponiajs/common` and `@aponiajs/platform-core`, and on
`graphql-yoga` for the fetch handler. `graphql` is a peer dependency the
application installs. It has no Elysia dependency.

## Links

- [Package README](./README.md)
- [GraphQL Yoga](https://the-guild.dev/graphql/yoga-server)
- [Plugin package authoring](../../docs/tooling/plugin-packages.md)
- [Platform parity](../../docs/platforms/platform-parity.md)
- [Configuration](../../docs/build/configuration.md)
- [Published packages](../../docs/reference/packages.md)
