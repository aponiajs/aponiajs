import {
  AponiaError,
  getCatchMetadata,
  httpErrors,
  HttpError,
  HttpException,
  matchesFilter,
  type ArgumentsHost,
  type ClassToken,
  type ConfigurationToken,
  type ExceptionFilter,
  type Interceptor,
  type RequestMethod,
  type RouteContext,
} from "@aponiajs/common";
import { NoSchemaIntrospectionCustomRule } from "graphql";
import { createSchema, createYoga } from "graphql-yoga";
import type { Plugin } from "graphql-yoga";
import type { HttpPolicy } from "@aponiajs/common";
import type {
  GraphQLConfiguration,
  GraphQLPolicyEnhancers,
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
 * The envelop plugin that refuses introspection, written with graphql's own
 * `NoSchemaIntrospectionCustomRule` rather than a new dependency: yoga has no
 * introspection option of its own, and the rule is the same validation rule
 * every GraphQL server that disables introspection runs. A query that asks
 * for `__schema` or `__type` is answered with a validation error and no
 * schema data; `__typename` is not introspection and keeps working.
 */
const disableIntrospection: Plugin = {
  onValidate({ addValidationRule }) {
    addValidationRule(NoSchemaIntrospectionCustomRule);
  },
};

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
 * Interceptors declared for the endpoint run around Yoga on the same
 * `ExecutionContext`: `interceptBefore` in declaration order before the user
 * merge, `interceptAfter` in reverse declaration order on the parsed JSON
 * result of the GraphQL execution. A response that is not JSON — the GraphiQL
 * page, a Server-Sent Events stream — passes through untouched, because there
 * is no handler result to transform. A `Response` returned by
 * `interceptAfter` is answered as-is.
 *
 * Exception filters declared for the endpoint answer a failure of the
 * execution itself — an interceptor that throws, or Yoga failing to run at
 * all — in declaration order, on the same `ArgumentsHost` shape a route's
 * filters receive, and only when the thrown value matches the types the
 * filter's `@Catch()` declares. What no filter answers falls through to the
 * default mapping: an `HttpError` or `HttpException` answers with its own
 * response, and anything else answers `500` Problem Details without leaking
 * its message. A resolver that throws does not reach these filters: Yoga
 * catches a resolver failure and answers it as a GraphQL `errors` entry with
 * status `200`, so there is no thrown value for a filter to answer. Guard
 * failures keep their own handling above and do not reach the filters.
 *
 * Introspection and GraphiQL are enabled unless the application is running
 * in production, where both are disabled: introspection hands any caller the
 * full shape of the API, and GraphiQL is a developer tool that also runs
 * introspection queries against the live schema. An explicit `introspection`
 * or `graphiql` option overrides the production default either way. What
 * counts as production is the `production` flag, which defaults to
 * `process.env.NODE_ENV === "production"`. The module's resolved values are
 * authoritative: a `graphiql` value passed through the schema options is
 * overridden by them.
 *
 * No guard, interceptor, or filter declared means none runs: the endpoint
 * answers exactly as it did before enhancers existed. A global `APP_GUARD`,
 * `APP_INTERCEPTOR`, or `APP_FILTER` does not reach the endpoint; only what
 * the registration declares runs.
 *
 * @internal
 */
export function buildGraphQLPolicy(
  path: string,
  options: GraphQLSchemaOptions,
  enhancers: GraphQLPolicyEnhancers = {},
): HttpPolicy {
  const { guards = [], interceptors = [], filters = [] } = enhancers;
  const isProduction = enhancers.production ?? process.env.NODE_ENV === "production";
  const introspectionEnabled = enhancers.introspection ?? !isProduction;
  const graphiqlEnabled = enhancers.graphiql ?? !isProduction;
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
    graphiql: graphiqlEnabled,
    plugins: [...(rest.plugins ?? []), ...(introspectionEnabled ? [] : [disableIntrospection])],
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
      try {
        for (const interceptor of interceptors) {
          await interceptor.interceptBefore?.(executionContext);
        }
        // An interceptor runs before the user merge, so a `user` it writes
        // onto the request context is merged the same way a guard-written
        // one is, whenever the merge runs.
        const user = (context as { readonly user?: unknown }).user;
        if (user !== undefined) {
          usersByRequest.set(request, user);
        }
        let response = await yoga.fetch(request);
        if (interceptors.length > 0) {
          response = await applyInterceptAfter(interceptors, executionContext, response);
        }
        return response;
      } catch (error) {
        return answerGraphQLFailure(error, filters, executionContext);
      }
    },
  };
}

/**
 * Runs the declared interceptors' `interceptAfter` over a GraphQL response,
 * in reverse declaration order — the value the handler returned, exactly as a
 * route's `interceptAfter` receives it.
 *
 * Only a JSON GraphQL response is transformed: the GraphiQL page and a
 * Server-Sent Events stream pass through untouched, because there is no
 * handler result to transform. A returned value replaces the result;
 * `undefined` keeps it; a `Response` is answered as-is. The re-serialized
 * response keeps the status and headers of the original, except for a
 * `content-length` the new body no longer matches.
 */
async function applyInterceptAfter(
  interceptors: readonly Interceptor[],
  executionContext: GraphQLExecutionContext,
  response: Response,
): Promise<Response> {
  const contentType = response.headers.get("content-type") ?? "";
  if (
    !contentType.includes("application/json") &&
    !contentType.includes("application/graphql-response+json")
  ) {
    return response;
  }
  let value: unknown = await response.json();
  for (const interceptor of [...interceptors].reverse()) {
    const settled = await interceptor.interceptAfter?.(executionContext, value);
    if (settled !== undefined) {
      value = settled;
    }
  }
  if (value instanceof Response) {
    return value;
  }
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(JSON.stringify(value), { status: response.status, headers });
}

/**
 * Answers a failure of the GraphQL execution itself — an interceptor that
 * throws, or Yoga failing to run at all — the way a route answers one: the
 * declared filters run first, in declaration order, and only when the thrown
 * value matches the types the filter's `@Catch()` declares. A filter that
 * answers with a `Response` has it answered as-is; any other answer is
 * serialized as a JSON body with status `200`; `undefined` or `null` declines
 * to the next filter, and a filter that throws declines as well. What no
 * filter answers falls through to the default mapping: an `HttpError` or
 * `HttpException` answers with its own response, and anything else answers
 * `500` Problem Details without leaking its message.
 */
async function answerGraphQLFailure(
  error: unknown,
  filters: readonly ExceptionFilter[],
  host: ArgumentsHost,
): Promise<Response> {
  for (const filter of filters) {
    if (!matchesFilter(getCatchMetadata(filter.constructor as ClassToken<unknown>), error)) {
      continue;
    }
    try {
      const answered = await filter.catch(error, host);
      if (answered === undefined || answered === null) {
        continue;
      }
      if (answered instanceof Response) {
        return answered;
      }
      return new Response(JSON.stringify(answered), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    } catch {
      // A filter that throws declines, leaving the decision to the next
      // filter or the default mapping. The endpoint has no logger on this
      // path to report it through, so the decline is silent.
      continue;
    }
  }
  if (error instanceof HttpError || error instanceof HttpException) {
    return error.toResponse();
  }
  return httpErrors
    .internalServerError("The GraphQL endpoint could not complete this request.")
    .toResponse();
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
