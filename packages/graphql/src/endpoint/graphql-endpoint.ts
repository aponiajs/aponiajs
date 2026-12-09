import {
  AponiaError,
  httpErrors,
  HttpError,
  type CanActivate,
  type ConfigurationToken,
  type RequestMethod,
  type RouteContext,
} from "@aponiajs/common";
import { createSchema, createYoga } from "graphql-yoga";
import type { HttpPolicy } from "@aponiajs/common";
import type {
  GraphQLConfiguration,
  GraphQLSchemaOptions,
} from "../interfaces/graphql-endpoint.interface.ts";
import { GraphQLExecutionContext } from "./graphql-execution-context.ts";

/**
 * Reads the mount path out of the value a configuration validated into.
 *
 * A guard rather than a cast: a `defineConfiguration` transform is arbitrary
 * JavaScript, so a path the endpoint cannot serve is refused before yoga is
 * built.
 *
 * @internal
 */
export function readGraphQLMount<TSourceValue>(
  value: TSourceValue,
  configuration: ConfigurationToken<GraphQLConfiguration>,
): string {
  const name = configuration.description;
  const candidate = value as RawGraphQLConfiguration | null | undefined;

  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
    throw invalidConfigurationValue(name, ['"path" must be a non-empty string beginning with "/"']);
  }

  const issues: string[] = [];

  if (
    typeof candidate.path !== "string" ||
    candidate.path.trim().length === 0 ||
    !candidate.path.startsWith("/")
  ) {
    issues.push('"path" must be a non-empty string beginning with "/"');
  }

  if (issues.length > 0) {
    throw invalidConfigurationValue(name, issues);
  }

  return (candidate as GraphQLConfiguration).path;
}

/**
 * Builds the neutral GraphQL endpoint one registration contributes.
 *
 * The handler is `graphql-yoga`'s own fetch handler, so the same registration
 * answers the same query on every platform: the policy matches the declared
 * path and delegates the request, and yoga owns the schema, the resolvers, the
 * error shapes, and GraphiQL.
 *
 * Guards declared for the endpoint run before Yoga, in declaration order, on
 * the same `ExecutionContext` shape a route's guards receive, so a guard
 * written against routes (`AuthGuard`, `RolesGuard`, a custom guard) runs
 * unchanged here. Any falsy answer refuses with `403` Problem Details; a
 * thrown `HttpError` answers with its own response (notably `401`); anything
 * else a guard throws is a failure and answers `500` Problem Details without
 * leaking its message. A guard that writes `user` onto the request context —
 * as `AuthGuard` does — has that user merged into the context Yoga hands the
 * resolvers, beside whatever context the registration itself declared.
 *
 * No guard declared means no guard runs: the endpoint answers exactly as it
 * did before guards existed.
 *
 * @internal
 */
export function buildGraphQLPolicy(
  path: string,
  options: GraphQLSchemaOptions,
  guards: readonly CanActivate[] = [],
): HttpPolicy {
  const { typeDefs, resolvers, ...rest } = options as GraphQLSchemaOptions & {
    readonly typeDefs?: unknown;
    readonly resolvers?: unknown;
  };
  const schema =
    typeDefs === undefined
      ? (rest as { readonly schema?: unknown }).schema
      : createSchema({
          typeDefs: typeDefs as never,
          resolvers: resolvers as never,
        });
  // The user a guard wrote onto the request context, keyed by the request
  // Yoga receives, so the resolver context carries it without the guard
  // needing to know about Yoga.
  const usersByRequest = new WeakMap<Request, unknown>();
  const needsContextMerge = rest.context !== undefined || guards.length > 0;
  const yoga = createYoga({
    ...rest,
    schema: schema as never,
    graphqlEndpoint: path,
    ...(needsContextMerge
      ? {
          context: async (initialContext: { readonly request: Request }) => {
            const base = (await (typeof rest.context === "function"
              ? rest.context(initialContext as never)
              : rest.context)) as Record<string, unknown> | undefined;
            const user = usersByRequest.get(initialContext.request);
            return user === undefined ? (base ?? {}) : { ...base, user };
          },
        }
      : {}),
  });
  return {
    name: "graphql",
    onRequest: async (request) => {
      let pathname: string;
      try {
        pathname = new URL(request.url).pathname;
      } catch {
        return undefined;
      }
      if (pathname !== path) {
        return undefined;
      }
      const context = {
        request,
        path,
        set: { headers: {}, status: 200 },
        body: undefined,
        query: {},
        params: {},
        headers: {},
        cookie: {},
      } as unknown as RouteContext;
      const executionContext = new GraphQLExecutionContext(
        context,
        request.method as RequestMethod,
        path,
      );
      for (const guard of guards) {
        let allowed: boolean;
        try {
          allowed = await guard.canActivate(executionContext);
        } catch (error) {
          if (error instanceof HttpError) {
            return error.toResponse();
          }
          return httpErrors
            .internalServerError("A guard failed while protecting the GraphQL endpoint.")
            .toResponse();
        }
        // Any falsy answer refuses; only a truthy answer reaches Yoga.
        if (!allowed) {
          return httpErrors.forbidden("A guard refused this request.").toResponse();
        }
      }
      const user = (context as { readonly user?: unknown }).user;
      if (user !== undefined) {
        usersByRequest.set(request, user);
      }
      return yoga.fetch(request);
    },
  };
}

/**
 * The shape a JavaScript caller can produce in place of what
 * `GraphQLConfiguration` promises.
 */
interface RawGraphQLConfiguration {
  readonly path?: unknown;
}

function invalidConfigurationValue(name: string, issues: readonly string[]): AponiaError {
  return new AponiaError(
    "INVALID_CONFIGURATION_VALUE",
    `Configuration "${name}" is not a valid GraphQL configuration.`,
    { configuration: name, issues: Object.freeze([...issues]) },
  );
}
