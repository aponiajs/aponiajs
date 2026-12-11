import { expect, test } from "bun:test";
import {
  AponiaError,
  APP_FILTER,
  APP_GUARD,
  APP_INTERCEPTOR,
  Catch,
  Controller,
  Get,
  HttpError,
  HttpException,
  Injectable,
  Module,
  UseGuards,
  defineConfiguration,
  type AponiaErrorCode,
  type ArgumentsHost,
  type CanActivate,
  type ExceptionFilter,
  type ExecutionContext,
  type Interceptor,
} from "@aponiajs/common";
import { AponiaFactory, httpErrors, inspectAponiaApplication } from "@aponiajs/platform-elysia";
import { GraphQLObjectType, GraphQLSchema, GraphQLString } from "graphql";
import { z } from "zod";
import { GraphQLModule } from "./index.ts";
import type { GraphQLConfiguration } from "./index.ts";
import { buildGraphQLPolicy } from "./endpoint/graphql-endpoint.ts";

function codeOf(error: unknown): AponiaErrorCode | undefined {
  return error instanceof AponiaError ? error.code : undefined;
}

/**
 * The path declaration of the shape an environment supplies: one variable for
 * the endpoint, with the default that makes `source: {}` a complete
 * declaration.
 *
 * Every case names its configuration, so a refusal names the declaration the
 * case wrote rather than an anonymous one. The value carries one field, which
 * is the whole contract this package adds over the raw plugin: a mount path
 * stated once, that the module sets as both the plugin's `path` and yoga's
 * `graphqlEndpoint`.
 */
function pathOf(name: string) {
  return defineConfiguration(
    z
      .object({ GRAPHQL_PATH: z.string().min(1).default("/graphql") })
      .transform(({ GRAPHQL_PATH }) => ({ path: GRAPHQL_PATH }) satisfies GraphQLConfiguration),
    `graphql.${name}`,
  );
}

/** The same declaration with no defaults, so an empty source is what a schema refuses. */
function requiredPathOf(name: string) {
  return defineConfiguration(
    z
      .object({ GRAPHQL_PATH: z.string().min(1) })
      .transform(({ GRAPHQL_PATH }) => ({ path: GRAPHQL_PATH }) satisfies GraphQLConfiguration),
    `graphql.${name}`,
  );
}

const typeDefs = `type Query { hello: String }`;

const resolvers = { Query: { hello: (): string => "world" } };

/** The GraphQL request body one case posts, so the shape is stated once. */
function queryBody(query: string): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query }),
  };
}

@Controller("ping")
class PingController {
  @Get("/")
  ping(): string {
    return "pong";
  }
}

@Injectable()
class GreetingService {
  greet(): string {
    return "from-service";
  }
}

/** A provider the GraphQL module imports, so a resolver can close over it. */
@Module({ providers: [GreetingService], exports: [GreetingService] })
class GreetingModule {}

test("answers a query at the default path, with a resolver served by an injected service", async (): Promise<void> => {
  const GraphQLConfig = pathOf("default");

  @Module({
    imports: [
      GreetingModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [GreetingModule],
        inject: [GreetingService],
        useFactory: (greetings: GreetingService) => ({
          typeDefs,
          resolvers: { Query: { hello: (): string => greetings.greet() } },
        }),
      }),
    ],
    controllers: [PingController],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql?query={hello}"),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { hello: "from-service" } });

    const posted = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(posted.status).toBe(200);
    expect(await posted.json()).toEqual({ data: { hello: "from-service" } });

    // A controller beside the endpoint keeps answering: the registration mounts
    // through `use()`, outside the compiled route table, rather than replacing
    // it.
    const ping = await application.handle(new Request("http://localhost/ping"));

    expect(ping.status).toBe(200);
    expect(await ping.text()).toBe("pong");

    // The module provides the configuration it consumes and exports it, so the
    // application reads back the same validated value the endpoint was built
    // from.
    expect(application.get(GraphQLConfig)).toEqual({ path: "/graphql" });
  } finally {
    await application.close();
  }
});

test("answers the declared non-default path and not the default one", async (): Promise<void> => {
  const GraphQLConfig = pathOf("custom");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: { GRAPHQL_PATH: "/gql" },
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(new Request("http://localhost/gql?query={hello}"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { hello: "world" } });

    const posted = await application.handle(
      new Request("http://localhost/gql", queryBody("{hello}")),
    );

    expect(posted.status).toBe(200);
    expect(await posted.json()).toEqual({ data: { hello: "world" } });

    // The default path is not mounted beside the declared one.
    expect(
      (await application.handle(new Request("http://localhost/graphql?query={hello}"))).status,
    ).toBe(404);
  } finally {
    await application.close();
  }
});

test("serves a prebuilt schema the factory returns unchanged", async (): Promise<void> => {
  const GraphQLConfig = pathOf("schema");

  const schema = new GraphQLSchema({
    query: new GraphQLObjectType({
      name: "Query",
      fields: { hello: { type: GraphQLString, resolve: (): string => "prebuilt" } },
    }),
  });

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        useFactory: () => ({ schema }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql?query={hello}"),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { hello: "prebuilt" } });
  } finally {
    await application.close();
  }
});

test("keeps a guard off the endpoint while the guard still refuses its own controller", async (): Promise<void> => {
  @Injectable()
  class RefusingGuard implements CanActivate {
    canActivate(): boolean {
      throw httpErrors.forbidden("A guard refused this request.");
    }
  }

  @Controller("guarded")
  class GuardedController {
    @Get("/open")
    @UseGuards(RefusingGuard)
    open(): string {
      return "never";
    }
  }

  const GraphQLConfig = pathOf("guarded");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
    controllers: [GuardedController],
    providers: [RefusingGuard],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    // The endpoint mounts through `use()`, outside the compiled route table,
    // so no guard, interceptor, or exception filter the platform compiles for
    // routes reaches it: the query answers while the guarded route refuses.
    const endpoint = await application.handle(
      new Request("http://localhost/graphql?query={hello}"),
    );

    expect(endpoint.status).toBe(200);
    expect(await endpoint.json()).toEqual({ data: { hello: "world" } });

    const refused = await application.handle(new Request("http://localhost/guarded/open"));

    expect(refused.status).toBe(403);
    expect(refused.headers.get("content-type")).toContain("application/problem+json");
  } finally {
    await application.close();
  }
});

test("refuses the endpoint with 403 Problem Details when a declared guard refuses", async (): Promise<void> => {
  @Injectable()
  class RefusingGuard implements CanActivate {
    canActivate(): boolean {
      return false;
    }
  }

  @Module({ providers: [RefusingGuard], exports: [RefusingGuard] })
  class GuardModule {}

  const GraphQLConfig = pathOf("guarded-endpoint");

  @Module({
    imports: [
      GuardModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [GuardModule],
        guards: [RefusingGuard],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const refused = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(refused.status).toBe(403);
    expect(refused.headers.get("content-type")).toContain("application/problem+json");
    expect((await refused.json()).status).toBe(403);
  } finally {
    await application.close();
  }
});

test("refuses the endpoint when a declared guard returns undefined instead of false", async (): Promise<void> => {
  @Injectable()
  class UndefinedGuard implements CanActivate {
    // The declared contract promises a boolean; the cast is the test's
    // point — a guard that returns a falsy value at runtime is refused even
    // though its type promises otherwise.
    canActivate(): boolean {
      return undefined as unknown as boolean;
    }
  }

  @Module({ providers: [UndefinedGuard], exports: [UndefinedGuard] })
  class GuardModule {}

  const GraphQLConfig = pathOf("guarded-undefined");

  @Module({
    imports: [
      GuardModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [GuardModule],
        guards: [UndefinedGuard],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const refused = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(refused.status).toBe(403);
    expect(refused.headers.get("content-type")).toContain("application/problem+json");
  } finally {
    await application.close();
  }
});

test("answers the endpoint when a declared guard allows and passes the user it wrote into the resolver context", async (): Promise<void> => {
  @Injectable()
  class UserGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
      (context.switchToHttp().getRequest() as { user?: unknown }).user = { id: "u1" };
      return true;
    }
  }

  @Module({ providers: [UserGuard], exports: [UserGuard] })
  class GuardModule {}

  const GraphQLConfig = pathOf("guarded-user");
  const whoTypeDefs = `type Query { hello: String, who: String }`;

  @Module({
    imports: [
      GuardModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [GuardModule],
        guards: [UserGuard],
        useFactory: () => ({
          typeDefs: whoTypeDefs,
          resolvers: {
            Query: {
              hello: (): string => "world",
              who: (
                _parent: unknown,
                _args: unknown,
                context: { readonly user?: { readonly id?: string } },
              ): string => context.user?.id ?? "anonymous",
            },
          },
        }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello who}")),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { hello: "world", who: "u1" } });
  } finally {
    await application.close();
  }
});

test("answers a declared guard's thrown HttpError with that error's response", async (): Promise<void> => {
  @Injectable()
  class UnauthorizedGuard implements CanActivate {
    canActivate(): boolean {
      throw httpErrors.unauthorized("No token.");
    }
  }

  @Module({ providers: [UnauthorizedGuard], exports: [UnauthorizedGuard] })
  class GuardModule {}

  const GraphQLConfig = pathOf("guarded-unauthorized");

  @Module({
    imports: [
      GuardModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [GuardModule],
        guards: [UnauthorizedGuard],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const refused = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(refused.status).toBe(401);
    expect(refused.headers.get("content-type")).toContain("application/problem+json");
  } finally {
    await application.close();
  }
});

test("fails the boot when a declared guard token no module provides", async (): Promise<void> => {
  @Injectable()
  class UnprovidedGuard implements CanActivate {
    canActivate(): boolean {
      return true;
    }
  }

  const GraphQLConfig = pathOf("guard-missing");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        guards: [UnprovidedGuard],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  let failure: unknown;

  try {
    await AponiaFactory.create(AppModule, { logger: false });
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(AponiaError);
  expect(codeOf(failure)).toBe("MISSING_PROVIDER");
});

test("refuses introspection and does not serve GraphiQL when production is declared", async (): Promise<void> => {
  const GraphQLConfig = pathOf("production");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        production: true,
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const refused = await application.handle(
      new Request("http://localhost/graphql", queryBody("{ __schema { types { name } } }")),
    );

    expect(refused.status).toBe(200);

    // Probed, not guessed: yoga answers a refused introspection query with a
    // validation error and no schema data, so the status stays 200 and the
    // proof is the error code and the missing `data`.
    const body = (await refused.json()) as {
      readonly data?: unknown;
      readonly errors?: readonly { readonly extensions?: { readonly code?: unknown } }[];
    };

    expect(body.data).toBeUndefined();
    expect(body.errors?.length).toBeGreaterThan(0);
    expect(body.errors?.[0]?.extensions?.code).toBe("GRAPHQL_VALIDATION_FAILED");
    expect(JSON.stringify(body)).not.toContain('"Query"');

    // `__typename` is not introspection: the same production endpoint still
    // answers it.
    const typename = await application.handle(
      new Request("http://localhost/graphql", queryBody("{ __typename }")),
    );

    expect(typename.status).toBe(200);
    expect(await typename.json()).toEqual({ data: { __typename: "Query" } });

    // GraphiQL is not served: yoga declines the explorer with 406 and a body
    // that holds no explorer.
    const explorer = await application.handle(
      new Request("http://localhost/graphql", { headers: { accept: "text/html" } }),
    );

    expect(explorer.status).toBe(406);
    expect(await explorer.text()).not.toContain("GraphiQL");
  } finally {
    await application.close();
  }
});

test("answers introspection and serves GraphiQL outside production", async (): Promise<void> => {
  const GraphQLConfig = pathOf("development");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        production: false,
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const answered = await application.handle(
      new Request("http://localhost/graphql", queryBody("{ __schema { types { name } } }")),
    );

    expect(answered.status).toBe(200);

    const body = (await answered.json()) as {
      readonly data?: {
        readonly __schema?: { readonly types?: readonly { readonly name?: string }[] };
      };
    };
    const names = body.data?.__schema?.types?.map((type) => type.name) ?? [];

    expect(names).toContain("Query");

    const explorer = await application.handle(
      new Request("http://localhost/graphql", { headers: { accept: "text/html" } }),
    );

    expect(explorer.status).toBe(200);
    expect(await explorer.text()).toContain("GraphiQL");
  } finally {
    await application.close();
  }
});

test("keeps introspection when explicitly enabled in production, and still hides GraphiQL", async (): Promise<void> => {
  const GraphQLConfig = pathOf("production-introspection");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        production: true,
        introspection: true,
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const answered = await application.handle(
      new Request("http://localhost/graphql", queryBody("{ __schema { types { name } } }")),
    );

    expect(answered.status).toBe(200);

    const body = (await answered.json()) as {
      readonly data?: {
        readonly __schema?: { readonly types?: readonly { readonly name?: string }[] };
      };
    };
    const names = body.data?.__schema?.types?.map((type) => type.name) ?? [];

    expect(names).toContain("Query");

    const explorer = await application.handle(
      new Request("http://localhost/graphql", { headers: { accept: "text/html" } }),
    );

    expect(explorer.status).toBe(406);
  } finally {
    await application.close();
  }
});

test("keeps GraphiQL when explicitly enabled in production, and still refuses introspection", async (): Promise<void> => {
  const GraphQLConfig = pathOf("production-graphiql");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        production: true,
        graphiql: true,
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const explorer = await application.handle(
      new Request("http://localhost/graphql", { headers: { accept: "text/html" } }),
    );

    expect(explorer.status).toBe(200);
    expect(await explorer.text()).toContain("GraphiQL");

    const refused = await application.handle(
      new Request("http://localhost/graphql", queryBody("{ __schema { types { name } } }")),
    );

    const body = (await refused.json()) as {
      readonly data?: unknown;
      readonly errors?: readonly { readonly extensions?: { readonly code?: unknown } }[];
    };

    expect(body.data).toBeUndefined();
    expect(body.errors?.[0]?.extensions?.code).toBe("GRAPHQL_VALIDATION_FAILED");
  } finally {
    await application.close();
  }
});

test("disables introspection and GraphiQL when explicitly disabled outside production", async (): Promise<void> => {
  const GraphQLConfig = pathOf("explicitly-disabled");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        introspection: false,
        graphiql: false,
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const refused = await application.handle(
      new Request("http://localhost/graphql", queryBody("{ __schema { types { name } } }")),
    );

    const body = (await refused.json()) as {
      readonly data?: unknown;
      readonly errors?: readonly { readonly extensions?: { readonly code?: unknown } }[];
    };

    expect(body.data).toBeUndefined();
    expect(body.errors?.[0]?.extensions?.code).toBe("GRAPHQL_VALIDATION_FAILED");

    const explorer = await application.handle(
      new Request("http://localhost/graphql", { headers: { accept: "text/html" } }),
    );

    expect(explorer.status).toBe(406);
  } finally {
    await application.close();
  }
});

test("runs declared interceptors around a resolver in order and lets them transform the result", async (): Promise<void> => {
  const calls: string[] = [];

  @Injectable()
  class FirstInterceptor implements Interceptor {
    interceptBefore(): void {
      calls.push("first-before");
    }

    interceptAfter(): undefined {
      calls.push("first-after");
      return undefined;
    }
  }

  @Injectable()
  class TransformingInterceptor implements Interceptor {
    interceptBefore(): void {
      calls.push("second-before");
    }

    interceptAfter(): { readonly data: { readonly hello: string } } {
      calls.push("second-after");
      return { data: { hello: "intercepted" } };
    }
  }

  @Module({
    providers: [FirstInterceptor, TransformingInterceptor],
    exports: [FirstInterceptor, TransformingInterceptor],
  })
  class InterceptorModule {}

  const GraphQLConfig = pathOf("intercepted");

  @Module({
    imports: [
      InterceptorModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [InterceptorModule],
        interceptors: [FirstInterceptor, TransformingInterceptor],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { hello: "intercepted" } });
    // `interceptBefore` runs in declaration order, `interceptAfter` in
    // reverse order — and the first interceptor returning `undefined` keeps
    // the transformed value rather than replacing it.
    expect(calls).toEqual(["first-before", "second-before", "second-after", "first-after"]);
  } finally {
    await application.close();
  }
});

test("answers a Response a declared interceptor returns from interceptAfter as-is", async (): Promise<void> => {
  @Injectable()
  class RespondingInterceptor implements Interceptor {
    interceptAfter(): Response {
      return new Response("custom", { status: 201 });
    }
  }

  @Module({ providers: [RespondingInterceptor], exports: [RespondingInterceptor] })
  class InterceptorModule {}

  const GraphQLConfig = pathOf("intercepted-response");

  @Module({
    imports: [
      InterceptorModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [InterceptorModule],
        interceptors: [RespondingInterceptor],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(response.status).toBe(201);
    expect(await response.text()).toBe("custom");
  } finally {
    await application.close();
  }
});

test("passes a non-JSON response through declared interceptors untouched", async (): Promise<void> => {
  let afterRan = false;

  @Injectable()
  class TransformingInterceptor implements Interceptor {
    interceptAfter(): { readonly data: { readonly hello: string } } {
      afterRan = true;
      return { data: { hello: "intercepted" } };
    }
  }

  @Module({ providers: [TransformingInterceptor], exports: [TransformingInterceptor] })
  class InterceptorModule {}

  const GraphQLConfig = pathOf("intercepted-graphiql");

  @Module({
    imports: [
      InterceptorModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        production: false,
        imports: [InterceptorModule],
        interceptors: [TransformingInterceptor],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    // The GraphiQL page is HTML, not a handler result, so there is nothing
    // for `interceptAfter` to transform — and it does not run.
    const explorer = await application.handle(
      new Request("http://localhost/graphql", { headers: { accept: "text/html" } }),
    );

    expect(explorer.status).toBe(200);
    expect(await explorer.text()).toContain("GraphiQL");
    expect(afterRan).toBe(false);
  } finally {
    await application.close();
  }
});

test("answers a declared filter's conversion of a thrown HttpError", async (): Promise<void> => {
  let filtered = false;

  @Injectable()
  class ThrowingInterceptor implements Interceptor {
    interceptBefore(): void {
      throw httpErrors.unauthorized("No token.");
    }
  }

  @Catch(HttpError)
  @Injectable()
  class UnauthorizedFilter implements ExceptionFilter {
    catch(error: unknown, _host: ArgumentsHost): Response {
      filtered = true;
      return (error as HttpError).toResponse();
    }
  }

  @Module({
    providers: [ThrowingInterceptor, UnauthorizedFilter],
    exports: [ThrowingInterceptor, UnauthorizedFilter],
  })
  class EnhancerModule {}

  const GraphQLConfig = pathOf("filtered-http");

  @Module({
    imports: [
      EnhancerModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [EnhancerModule],
        interceptors: [ThrowingInterceptor],
        filters: [UnauthorizedFilter],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).toContain("application/problem+json");
    expect(filtered).toBe(true);
  } finally {
    await application.close();
  }
});

test("answers a declared filter's conversion of a non-Http error as JSON", async (): Promise<void> => {
  @Injectable()
  class ThrowingInterceptor implements Interceptor {
    interceptBefore(): void {
      throw new Error("the execution failed");
    }
  }

  @Catch()
  @Injectable()
  class UnavailableFilter implements ExceptionFilter {
    catch(): { readonly error: string } {
      return { error: "unavailable" };
    }
  }

  @Module({
    providers: [ThrowingInterceptor, UnavailableFilter],
    exports: [ThrowingInterceptor, UnavailableFilter],
  })
  class EnhancerModule {}

  const GraphQLConfig = pathOf("filtered-error");

  @Module({
    imports: [
      EnhancerModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [EnhancerModule],
        interceptors: [ThrowingInterceptor],
        filters: [UnavailableFilter],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    // A filter that answers with a value rather than a `Response` is
    // serialized as a JSON body with status `200`, the way a route answers
    // one.
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ error: "unavailable" });
  } finally {
    await application.close();
  }
});

test("answers 500 Problem Details without leaking the message when no filter answers a non-Http error", async (): Promise<void> => {
  @Injectable()
  class ThrowingInterceptor implements Interceptor {
    interceptBefore(): void {
      throw new Error("secret-interceptor-message");
    }
  }

  @Module({ providers: [ThrowingInterceptor], exports: [ThrowingInterceptor] })
  class InterceptorModule {}

  const GraphQLConfig = pathOf("unfiltered-error");

  @Module({
    imports: [
      InterceptorModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [InterceptorModule],
        interceptors: [ThrowingInterceptor],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/problem+json");

    const body = (await response.json()) as { readonly status?: unknown };

    expect(body.status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("secret-interceptor-message");
  } finally {
    await application.close();
  }
});

test("answers a thrown HttpException with its own response when no filter answers it", async (): Promise<void> => {
  @Injectable()
  class ThrowingInterceptor implements Interceptor {
    interceptBefore(): void {
      throw new HttpException("Forbidden thing", 403);
    }
  }

  @Module({ providers: [ThrowingInterceptor], exports: [ThrowingInterceptor] })
  class InterceptorModule {}

  const GraphQLConfig = pathOf("unfiltered-exception");

  @Module({
    imports: [
      InterceptorModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [InterceptorModule],
        interceptors: [ThrowingInterceptor],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      statusCode: 403,
      message: "Forbidden thing",
      error: "HttpException",
    });
  } finally {
    await application.close();
  }
});

test("declines to the default mapping when declared filters do not match, decline, or throw", async (): Promise<void> => {
  @Injectable()
  class ThrowingInterceptor implements Interceptor {
    interceptBefore(): void {
      throw httpErrors.unauthorized("No token.");
    }
  }

  @Catch(HttpException)
  @Injectable()
  class NonMatchingFilter implements ExceptionFilter {
    catch(): Response {
      return new Response("never", { status: 418 });
    }
  }

  @Catch(HttpError)
  @Injectable()
  class ThrowingFilter implements ExceptionFilter {
    catch(): Response {
      throw new Error("the filter failed");
    }
  }

  @Catch(HttpError)
  @Injectable()
  class DecliningFilter implements ExceptionFilter {
    catch(): undefined {
      return undefined;
    }
  }

  @Module({
    providers: [ThrowingInterceptor, NonMatchingFilter, ThrowingFilter, DecliningFilter],
    exports: [ThrowingInterceptor, NonMatchingFilter, ThrowingFilter, DecliningFilter],
  })
  class EnhancerModule {}

  const GraphQLConfig = pathOf("declining-filters");

  @Module({
    imports: [
      EnhancerModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [EnhancerModule],
        interceptors: [ThrowingInterceptor],
        filters: [NonMatchingFilter, ThrowingFilter, DecliningFilter],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    // The first filter does not match the thrown `HttpError`, the second
    // throws and declines, the third declines — so the default mapping
    // answers the error with its own response.
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).toContain("application/problem+json");
  } finally {
    await application.close();
  }
});

test("hands a declared context function the initial context and its result to the resolvers", async (): Promise<void> => {
  const GraphQLConfig = pathOf("context-function");
  const whoTypeDefs = `type Query { hello: String, who: String }`;

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        useFactory: () => ({
          typeDefs: whoTypeDefs,
          resolvers: {
            Query: {
              hello: (): string => "world",
              who: (_parent: unknown, _args: unknown, context: { readonly who?: string }): string =>
                context.who ?? "anonymous",
            },
          },
          context: () => ({ who: "from-context" }),
        }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello who}")),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { hello: "world", who: "from-context" } });
  } finally {
    await application.close();
  }
});

test("hands a declared filter the endpoint's full host surface", async (): Promise<void> => {
  const seen: Record<string, unknown> = {};

  @Injectable()
  class ThrowingInterceptor implements Interceptor {
    interceptBefore(): void {
      throw httpErrors.unauthorized("No token.");
    }
  }

  @Catch(HttpError)
  @Injectable()
  class InspectingFilter implements ExceptionFilter {
    catch(_error: unknown, host: ArgumentsHost): Response {
      const execution = host as ExecutionContext;
      seen.class = typeof execution.getClass();
      seen.handler = typeof execution.getHandler();
      seen.handlerResult = execution.getHandler()();
      seen.route = execution.getRoute();
      seen.type = host.getType();
      seen.context = host.getContext();
      seen.rpcData = host.switchToRpc().getData();
      seen.rpcContext = host.switchToRpc().getContext();
      seen.wsClient = host.switchToWs().getClient();
      seen.wsData = host.switchToWs().getData();
      seen.wsPattern = host.switchToWs().getPattern();
      return new Response("inspected", { status: 418 });
    }
  }

  @Module({
    providers: [ThrowingInterceptor, InspectingFilter],
    exports: [ThrowingInterceptor, InspectingFilter],
  })
  class EnhancerModule {}

  const GraphQLConfig = pathOf("filter-host");

  @Module({
    imports: [
      EnhancerModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [EnhancerModule],
        interceptors: [ThrowingInterceptor],
        filters: [InspectingFilter],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(response.status).toBe(418);
    expect(await response.text()).toBe("inspected");
    // The filter host is the same execution context the guards and
    // interceptors run with: the endpoint's own class and handler identities,
    // the mounted route, the HTTP host, and the RPC and WebSocket views over
    // the same request context.
    expect(seen.class).toBe("function");
    expect(seen.handler).toBe("function");
    expect(seen.handlerResult).toBeUndefined();
    expect(seen.route).toEqual({ method: "POST", path: "/graphql" });
    expect(seen.type).toBe("http");
    expect((seen.context as { readonly request?: unknown }).request).toBeInstanceOf(Request);
    expect(seen.rpcData).toBeUndefined();
    expect(seen.rpcContext).toBe(seen.context);
    expect(seen.wsClient).toBeUndefined();
    expect(seen.wsData).toBeUndefined();
    expect(seen.wsPattern).toBe("");
  } finally {
    await application.close();
  }
});

test("fails the boot when a declared interceptor token no module provides", async (): Promise<void> => {
  @Injectable()
  class UnprovidedInterceptor implements Interceptor {}

  const GraphQLConfig = pathOf("interceptor-missing");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        interceptors: [UnprovidedInterceptor],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  let failure: unknown;

  try {
    await AponiaFactory.create(AppModule, { logger: false });
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(AponiaError);
  expect(codeOf(failure)).toBe("MISSING_PROVIDER");
});

test("fails the boot when a declared filter token no module provides", async (): Promise<void> => {
  @Injectable()
  class UnprovidedFilter implements ExceptionFilter {
    catch(): undefined {
      return undefined;
    }
  }

  const GraphQLConfig = pathOf("filter-missing");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        filters: [UnprovidedFilter],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  let failure: unknown;

  try {
    await AponiaFactory.create(AppModule, { logger: false });
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(AponiaError);
  expect(codeOf(failure)).toBe("MISSING_PROVIDER");
});

test("keeps global APP_GUARD, APP_INTERCEPTOR, and APP_FILTER off the endpoint", async (): Promise<void> => {
  const calls: string[] = [];

  @Injectable()
  class GlobalGuard implements CanActivate {
    canActivate(): boolean {
      calls.push("global-guard");
      return true;
    }
  }

  @Injectable()
  class GlobalInterceptor implements Interceptor {
    interceptBefore(): void {
      calls.push("global-before");
    }

    interceptAfter(_context: ExecutionContext, response: unknown): unknown {
      calls.push("global-after");
      return typeof response === "string" ? response.toUpperCase() : response;
    }
  }

  @Catch()
  @Injectable()
  class GlobalFilter implements ExceptionFilter {
    catch(): Response {
      calls.push("global-filter");
      return new Response("filtered", { status: 418 });
    }
  }

  @Controller("ping")
  class PingController {
    @Get("/")
    ping(): string {
      return "pong";
    }
  }

  @Controller("failing")
  class FailingController {
    @Get("/")
    fail(): string {
      throw new Error("controller failed");
    }
  }

  const GraphQLConfig = pathOf("global-off");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
    controllers: [PingController, FailingController],
    providers: [
      GlobalGuard,
      GlobalInterceptor,
      GlobalFilter,
      { provide: APP_GUARD, useValue: GlobalGuard },
      { provide: APP_INTERCEPTOR, useValue: GlobalInterceptor },
      { provide: APP_FILTER, useValue: GlobalFilter },
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const endpoint = await application.handle(
      new Request("http://localhost/graphql?query={hello}"),
    );

    expect(endpoint.status).toBe(200);
    expect(await endpoint.json()).toEqual({ data: { hello: "world" } });
    // None of the globals ran for the endpoint: the policy answers before
    // the route pipeline that compiles them.
    expect(calls).toEqual([]);

    const ping = await application.handle(new Request("http://localhost/ping"));

    expect(ping.status).toBe(200);
    expect(await ping.text()).toBe("PONG");
    expect(calls).toEqual(["global-guard", "global-before", "global-after"]);

    const failing = await application.handle(new Request("http://localhost/failing"));

    expect(failing.status).toBe(418);
    expect(await failing.text()).toBe("filtered");
  } finally {
    await application.close();
  }
});

test("answers 500 Problem Details without leaking the message when a declared guard throws a non-Http error", async (): Promise<void> => {
  @Injectable()
  class ThrowingGuard implements CanActivate {
    canActivate(): boolean {
      throw new Error("secret-guard-message");
    }
  }

  @Module({ providers: [ThrowingGuard], exports: [ThrowingGuard] })
  class GuardModule {}

  const GraphQLConfig = pathOf("guarded-failure");

  @Module({
    imports: [
      GuardModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [GuardModule],
        guards: [ThrowingGuard],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/problem+json");

    const body = (await response.json()) as { readonly status?: unknown };

    expect(body.status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("secret-guard-message");
  } finally {
    await application.close();
  }
});

test("answers a resolver failure with a GraphQL error rather than a thrown message", async (): Promise<void> => {
  const GraphQLConfig = pathOf("failure");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        useFactory: () => ({
          typeDefs,
          resolvers: {
            Query: {
              hello: (): string => {
                throw new Error("a resolver failed on purpose");
              },
            },
          },
        }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(response.status).toBe(200);

    // Probed, not guessed: yoga masks the thrown message, reports the failure
    // under the field that failed, and answers 200 with partial data.
    const body = (await response.json()) as {
      readonly errors?: readonly { readonly message?: unknown; readonly path?: unknown }[];
      readonly data?: unknown;
    };

    expect(body.data).toEqual({ hello: null });
    expect(body.errors).toHaveLength(1);
    expect(body.errors?.[0]?.path).toEqual(["hello"]);
    expect(JSON.stringify(body)).not.toContain("a resolver failed on purpose");
  } finally {
    await application.close();
  }
});

test("refuses a boot whose configuration the schema rejects", async (): Promise<void> => {
  const GraphQLConfig = requiredPathOf("required");

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        // `GRAPHQL_PATH` has no default, so the source is what the schema refuses.
        source: {},
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  let failure: unknown;

  try {
    await AponiaFactory.create(AppModule, { logger: false });
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(AponiaError);
  expect(codeOf(failure)).toBe("INVALID_CONFIGURATION_VALUE");
  expect((failure as AponiaError).details).toMatchObject({ configuration: "graphql.required" });
  expect((failure as AponiaError).details.issues).toHaveLength(1);
});

test("refuses a value only a runtime could produce, naming every field at once", async (): Promise<void> => {
  const GraphQLConfig = defineConfiguration(
    z.object({}).transform(() => ({ path: 42 }) as unknown as GraphQLConfiguration),
    "graphql.malformed",
  );

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  let failure: unknown;

  try {
    await AponiaFactory.create(AppModule, { logger: false });
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(AponiaError);
  expect(codeOf(failure)).toBe("INVALID_CONFIGURATION_VALUE");
  expect((failure as AponiaError).details).toMatchObject({ configuration: "graphql.malformed" });

  // The mount has one field, so the total list is the one issue the guard
  // states; the shape is what matters — `{ configuration, issues }` — because
  // a caller reads one contract whichever half refused.
  expect((failure as AponiaError).details.issues).toEqual([
    '"path" must be a non-empty string beginning with "/"',
  ]);
});

test("refuses a value that states no endpoint at all", async (): Promise<void> => {
  const GraphQLConfig = defineConfiguration(
    z.object({}).transform(() => null as unknown as GraphQLConfiguration),
    "graphql.noendpoint",
  );

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  let failure: unknown;

  try {
    await AponiaFactory.create(AppModule, { logger: false });
  } catch (error) {
    failure = error;
  }

  expect(codeOf(failure)).toBe("INVALID_CONFIGURATION_VALUE");
  expect((failure as AponiaError).details.issues).toEqual([
    '"path" must be a non-empty string beginning with "/"',
  ]);
});

test("refuses two registrations that share a key", async (): Promise<void> => {
  const GraphQLConfig = pathOf("shared-key");
  const options = {
    configuration: GraphQLConfig,
    source: {},
    useFactory: () => ({ typeDefs, resolvers }),
  } as const;

  const first = GraphQLModule.register({ ...options });
  const second = GraphQLModule.register({ ...options });

  @Module({ imports: [first, second] })
  class AppModule {}

  let failure: unknown;

  try {
    await AponiaFactory.create(AppModule, { logger: false });
  } catch (error) {
    failure = error;
  }

  // The key is the module's identity, so two registrations that share one are
  // not two modules: the graph refuses the boot rather than mounting one and
  // dropping the other.
  expect(codeOf(failure)).toBe("DUPLICATE_MODULE");
  expect((failure as AponiaError).details).toMatchObject({ module: "GraphQLModule[graphql]" });
});

test("mounts twice when two registrations use distinct keys, and reads back ambiguously", async (): Promise<void> => {
  const SharedConfig = pathOf("shared-token");

  const first = GraphQLModule.register({
    configuration: SharedConfig,
    source: {},
    key: "graphql-first",
    useFactory: () => ({ typeDefs, resolvers }),
  });
  const second = GraphQLModule.register({
    configuration: SharedConfig,
    source: {},
    key: "graphql-second",
    useFactory: () => ({ typeDefs, resolvers }),
  });

  @Module({ imports: [first, second] })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    // Both registrations are graph nodes, and both contribute a policy. A
    // request reaches the first policy's answer, so the endpoint is served once
    // rather than mounting twice.
    const moduleIds = inspectAponiaApplication(AppModule).modules.map((module) => module.id);

    expect(moduleIds.filter((id) => id.startsWith("GraphQLModule[graphql-")).toSorted()).toEqual([
      "GraphQLModule[graphql-first]",
      "GraphQLModule[graphql-second]",
    ]);

    const response = await application.handle(
      new Request("http://localhost/graphql?query={hello}"),
    );

    expect(response.status).toBe(200);

    // Both modules export the same configuration token, so reading it back is
    // the ambiguity the graph names rather than a winner it picks.
    let failure: unknown;

    try {
      application.get(SharedConfig);
    } catch (error) {
      failure = error;
    }

    expect(codeOf(failure)).toBe("AMBIGUOUS_PROVIDER");
  } finally {
    await application.close();
  }
});

test("answers the endpoint ahead of a controller at the same path", async (): Promise<void> => {
  const GraphQLConfig = pathOf("shadowed");

  @Controller("graphql")
  class ShadowController {
    @Get("/")
    shadow(): string {
      return "controller-wins";
    }
  }

  @Module({
    imports: [
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
    controllers: [ShadowController],
  })
  class AppModule {}

  // The endpoint is a request policy, so it answers before the router sees the
  // request. A controller at the same path stays reachable at a different
  // method or path, and no `DUPLICATE_ROUTE` is raised.
  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql?query={hello}"),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { hello: "world" } });
  } finally {
    await application.close();
  }
});

test("exports only the module from its barrel", async (): Promise<void> => {
  const barrel = (await import("./index.ts")) as Record<string, unknown>;

  expect(Object.keys(barrel).toSorted()).toEqual(["GraphQLModule"]);
});

test("merges a context function with the user a declared guard wrote", async (): Promise<void> => {
  @Injectable()
  class UserGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
      (context.switchToHttp().getRequest() as { user?: unknown }).user = { id: "u1" };
      return true;
    }
  }

  @Module({ providers: [UserGuard], exports: [UserGuard] })
  class GuardModule {}

  const GraphQLConfig = pathOf("guarded-context-function");
  const whoTypeDefs = `type Query { hello: String, who: String, tenant: String }`;

  @Module({
    imports: [
      GuardModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [GuardModule],
        guards: [UserGuard],
        useFactory: () => ({
          typeDefs: whoTypeDefs,
          context: () => ({ tenant: "acme" }),
          resolvers: {
            Query: {
              hello: (): string => "world",
              who: (
                _parent: unknown,
                _args: unknown,
                context: { readonly user?: { readonly id?: string } },
              ): string => context.user?.id ?? "anonymous",
              tenant: (
                _parent: unknown,
                _args: unknown,
                context: { readonly tenant?: string },
              ): string => context.tenant ?? "none",
            },
          },
        }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello who tenant}")),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: { hello: "world", who: "u1", tenant: "acme" },
    });
  } finally {
    await application.close();
  }
});

test("answers 500 without the thrown message when a declared guard throws a plain error", async (): Promise<void> => {
  @Injectable()
  class FailingGuard implements CanActivate {
    canActivate(): boolean {
      throw new Error("database connection string");
    }
  }

  @Module({ providers: [FailingGuard], exports: [FailingGuard] })
  class GuardModule {}

  const GraphQLConfig = pathOf("guarded-plain-error");

  @Module({
    imports: [
      GuardModule,
      GraphQLModule.register({
        configuration: GraphQLConfig,
        source: {},
        imports: [GuardModule],
        guards: [FailingGuard],
        useFactory: () => ({ typeDefs, resolvers }),
      }),
    ],
  })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const refused = await application.handle(
      new Request("http://localhost/graphql", queryBody("{hello}")),
    );

    expect(refused.status).toBe(500);
    expect(refused.headers.get("content-type")).toContain("application/problem+json");
    expect(await refused.text()).not.toContain("database connection string");
  } finally {
    await application.close();
  }
});

test("declines a request whose URL cannot be parsed, without answering", async () => {
  // A real Request cannot carry an unparseable URL — its constructor rejects
  // one — so the policy's invalid-URL decline is reached directly rather
  // than through a booted application.
  const policy = buildGraphQLPolicy("/graphql", { typeDefs, resolvers });

  expect(await policy.onRequest?.({ url: "::bad::" } as unknown as Request)).toBeUndefined();
});
