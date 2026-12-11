import type {
  CanActivate,
  ConfigurationToken,
  ExceptionFilter,
  Interceptor,
  ModuleImport,
  Token,
  TokenMap,
} from "@aponiajs/common";
import type { GraphQLConfiguration, GraphQLSchemaOptions } from "./graphql-endpoint.interface.ts";

/**
 * How an application declares its GraphQL endpoint in its `imports`.
 *
 * The endpoint arrives through `configuration`, which is the framework's seam
 * for a value that must be validated before it is used, and the schema arrives
 * through `useFactory`, which is where dependency injection reaches a resolver.
 * A resolver built inside the factory can close over any provider named in
 * `inject`, so a query is served by a service the container constructed rather
 * than by a module-level constant.
 *
 * The schema itself is deliberately **not** an Aponia route schema or a
 * `@Validation()` model. A GraphQL schema is `typeDefs` plus `resolvers`, or a
 * prebuilt `GraphQLSchema`, and every one of those is a live value the wrapped
 * plugin owns; `GraphQLSchemaOptions` is the plugin's own options type with the
 * two fields this package sets removed.
 */
export interface GraphQLModuleOptions<
  TDependencies extends readonly Token<unknown>[] = readonly [],
> {
  /**
   * The declaration whose value states the endpoint path.
   *
   * The module provides this token itself and exports it, so the application
   * can read the same validated value back. The value carries one field,
   * `path`, and the module sets the wrapped plugin's `path` and yoga's
   * `graphqlEndpoint` from it: a non-default endpoint is declared once, and the
   * `404` a raw plugin answers when only one of the two is set cannot happen
   * through this package.
   */
  readonly configuration: ConfigurationToken<GraphQLConfiguration>;
  /**
   * Modules whose exports the factory may inject.
   *
   * A provider the factory names in `inject` is resolved against the module
   * that declares the plugin, so a service the application wants a resolver to
   * use has to be exported by a module listed here.
   */
  readonly imports?: readonly ModuleImport[];
  /**
   * The providers the factory receives, resolved by the container.
   *
   * Omitted means the factory receives nothing beyond the validated
   * configuration, which is how a schema fixed in source is declared.
   */
  readonly inject?: TDependencies;
  /**
   * The guards the endpoint runs before Yoga, in declaration order.
   *
   * The endpoint is a request policy, not a mounted route, so no guard reaches
   * it on its own — not even a global `APP_GUARD`. A guard listed here runs
   * on the same `ExecutionContext` shape a route's guards receive, so
   * `AuthGuard`, `RolesGuard`, or a custom guard runs unchanged. Any falsy
   * answer refuses with `403` Problem Details; a thrown `HttpError` answers
   * with its own response (notably `401`).
   *
   * A guard token is resolved against the module that declares the plugin, so
   * a guard class has to be exported by a module listed in `imports`, and a
   * token no module provides fails the boot with `MISSING_PROVIDER` rather
   * than leaving the endpoint unguarded. Omitted means the endpoint answers
   * unguarded, exactly as it did before this option existed.
   */
  readonly guards?: readonly Token<CanActivate>[];
  /**
   * The interceptors the endpoint runs around Yoga, in declaration order.
   *
   * The endpoint is a request policy, not a mounted route, so no interceptor
   * reaches it on its own — not even a global `APP_INTERCEPTOR`. An
   * interceptor listed here runs on the same `ExecutionContext` shape a
   * route's interceptors receive: `interceptBefore` runs before Yoga, in
   * declaration order, and `interceptAfter` runs after Yoga, in reverse
   * declaration order, on the parsed JSON result of the GraphQL execution —
   * the value the handler returned, exactly as a route's `interceptAfter`
   * receives it. A returned value replaces the result; `undefined` keeps it.
   * A `Response` returned by `interceptAfter` is answered as-is.
   *
   * Interceptors only transform JSON GraphQL responses. A response that is
   * not JSON — the GraphiQL page, a Server-Sent Events stream — passes
   * through untouched, because there is no handler result to transform. An
   * interceptor that throws is answered the way a route answers one: the
   * declared filters run first, then an `HttpError` or `HttpException`
   * answers with its own response, and anything else answers `500` Problem
   * Details without leaking its message.
   *
   * An interceptor token is resolved against the module that declares the
   * plugin, so it has to be exported by a module listed in `imports`, and a
   * token no module provides fails the boot with `MISSING_PROVIDER` rather
   * than leaving the endpoint without the interceptor. Omitted means no
   * interceptor runs.
   */
  readonly interceptors?: readonly Token<Interceptor>[];
  /**
   * The exception filters the endpoint runs for a failure, in declaration
   * order.
   *
   * The endpoint is a request policy, not a mounted route, so no filter
   * reaches it on its own — not even a global `APP_FILTER`. A filter listed
   * here runs when an interceptor throws or Yoga itself throws, on the same
   * `ArgumentsHost` shape a route's filters receive, and only when the
   * thrown value matches the types its `@Catch()` declares (a filter with
   * no `@Catch()` arguments answers anything). The first filter that
   * answers wins: a `Response` is answered as-is, any other value is
   * answered as a JSON body with status `200`, and `undefined` or `null`
   * declines, leaving the decision to the next filter. A filter that throws
   * declines as well. What no filter answers falls through to the default
   * mapping: an `HttpError` or `HttpException` answers with its own
   * response, and anything else answers `500` Problem Details without
   * leaking its message.
   *
   * A resolver that throws does not reach these filters: Yoga catches a
   * resolver failure and answers it as a GraphQL `errors` entry with status
   * `200`, so there is no thrown value for a filter to answer. These filters
   * answer failures of the execution itself — an interceptor that throws, or
   * Yoga failing to run at all.
   *
   * A filter token is resolved against the module that declares the plugin,
   * so it has to be exported by a module listed in `imports`, and a token
   * no module provides fails the boot with `MISSING_PROVIDER`. Omitted
   * means the default mapping answers every failure.
   */
  readonly filters?: readonly Token<ExceptionFilter>[];
  /**
   * Whether the endpoint answers introspection queries (`__schema` and
   * `__type`).
   *
   * Omitted means enabled, unless the application is running in production,
   * where it is disabled: introspection hands any caller the full shape of
   * the API, which is a map of the schema no production client needs. A
   * disabled introspection query is answered with a GraphQL validation
   * error (`GRAPHQL_VALIDATION_FAILED`) and no schema data. The `__typename`
   * meta-field is not introspection and keeps working. Set this to `true`
   * explicitly to keep introspection in production — for example when a
   * production tool generates its client from the live schema — and to
   * `false` to disable it everywhere, including development.
   *
   * What counts as production is the `production` option below, which
   * defaults to `process.env.NODE_ENV === "production"`.
   */
  readonly introspection?: boolean;
  /**
   * Whether the endpoint serves the GraphiQL browser explorer.
   *
   * Omitted means served, unless the application is running in production,
   * where it is not served: GraphiQL is a developer tool that also runs
   * introspection queries against the live schema. Set this to `true`
   * explicitly to serve it in production, and to `false` to hide it
   * everywhere, including development.
   *
   * What counts as production is the `production` option below, which
   * defaults to `process.env.NODE_ENV === "production"`.
   */
  readonly graphiql?: boolean;
  /**
   * Whether the application is running in production.
   *
   * This is the flag the omitted `introspection` and `graphiql` defaults
   * read. Omitted means `process.env.NODE_ENV === "production"`. Set it
   * explicitly when the environment variable does not state the deployment
   * — for example in a test that boots the production shape without
   * mutating the process environment.
   */
  readonly production?: boolean;
  /**
   * Builds the schema half of the plugin's options from the injected
   * providers.
   *
   * Returns either `typeDefs` and `resolvers` or a prebuilt `schema`, exactly
   * as the wrapped plugin accepts them. The function runs once per boot, after
   * the providers it names exist, and its result is handed to the plugin
   * unchanged.
   */
  readonly useFactory: (...dependencies: TokenMap<TDependencies>) => GraphQLSchemaOptions;
  /**
   * The record the configuration's schema validates, instead of `process.env`.
   *
   * Present for the same reason `provideConfiguration` accepts it: a literal is
   * how a test validates without mutating the process.
   */
  readonly source?: Readonly<Record<string, unknown>>;
  /**
   * The module's stable identity, which is what the graph keys the registration
   * by.
   *
   * Two registrations under one key are one module identity, which the graph
   * refuses as a duplicate rather than mounting one and dropping the other.
   * Defaults to `"graphql"`.
   *
   * A distinct key does not buy a second endpoint. The module provides and
   * exports the same configuration token whichever key it is registered under,
   * so a root that imports two registrations resolves that token from two
   * imports that disagree and `application.get` raises `AMBIGUOUS_PROVIDER`.
   * One registration per application is the supported shape.
   */
  readonly key?: string;
}
