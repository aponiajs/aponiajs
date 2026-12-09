import { expect, test } from "bun:test";
import {
  AponiaError,
  Controller,
  Get,
  Injectable,
  Module,
  UseGuards,
  defineConfiguration,
  type AponiaErrorCode,
  type CanActivate,
  type ExecutionContext,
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
