import type { InferValidatorOutput } from "@aponiajs/common";
import type { RouteMapArtifact } from "../route-map.ts";

/**
 * The answer one treaty call resolves to.
 *
 * `data` is the parsed body on a 2xx status and `null` otherwise; `error` is
 * the parsed body on any other status and `null` on a 2xx. The two are never
 * both set, so a caller reads the status once and knows which half to trust.
 * `headers` are the response's own headers, for the pagination and rate-limit
 * values a body never carries.
 */
export interface ClientResult<TData> {
  readonly status: number;
  readonly data: TData | null;
  readonly error: unknown;
  readonly headers: Headers;
}

/** Splits `"/users/:id"` into `["users", ":id"]`; `"/"` into `[]`. */
export type SplitPath<TPath extends string> = TPath extends `/${infer TRest}`
  ? TRest extends ""
    ? []
    : SplitSegments<TRest>
  : SplitSegments<TPath>;

type SplitSegments<TPath extends string> = TPath extends `${infer THead}/${infer TTail}`
  ? [THead, ...SplitSegments<TTail>]
  : [TPath];

/** The path-parameter names a path template declares. */
type PathParamNames<TPath extends string> = TPath extends `${string}:${infer TParam}/${infer TRest}`
  ? TParam | PathParamNames<`/${TRest}`>
  : TPath extends `${string}:${infer TParam}`
    ? TParam
    : never;

/**
 * The path parameters a path template declares, as `{ name: string | number }`.
 *
 * This is the fallback when a route declares no `params` schema: the template
 * alone cannot say whether `:id` is a number or a string, so both are
 * accepted and the value is substituted into the path as written.
 */
export type ExtractPathParams<TPath extends string> = {
  readonly [K in PathParamNames<TPath>]: string | number;
};

type RoutePath<TRoute> = TRoute extends { readonly path: infer TPath extends string } ? TPath : "";

/**
 * The path parameters one route takes: the `params` schema's output when the
 * route declares one, the template's parameters otherwise.
 *
 * A schema is always an object — a Standard Schema validator, a TypeBox
 * schema, or a validation model class — so a non-object `params` slot falls
 * back to the template rather than inferring `unknown`.
 */
export type RouteParams<TRoute> = TRoute extends { readonly params: infer TParams }
  ? TParams extends object
    ? InferValidatorOutput<TParams>
    : ExtractPathParams<RoutePath<TRoute>>
  : ExtractPathParams<RoutePath<TRoute>>;

/**
 * A value the query serializer accepts: a primitive, an array of primitives
 * (one repeated key per item), or a nested value (one JSON-encoded value).
 * The free-form record below is built from it, so what the type allows is
 * what the transport sends.
 *
 * Widened from primitives-only on purpose: the serializer in
 * `transports/fetch.ts` already repeats a key for each array item and
 * JSON-encodes nested values, so a narrower type would reject calls the
 * transport sends correctly. Keep this type and the serializer in step.
 */
export type QueryValue =
  | string
  | number
  | boolean
  | readonly (string | number | boolean)[]
  | { readonly [key: string]: QueryValue };

/** The query a route accepts: the `query` schema's output, or a free-form record. */
export type RouteQuery<TRoute> = TRoute extends { readonly query: infer TQuery }
  ? TQuery extends object
    ? InferValidatorOutput<TQuery>
    : Record<string, QueryValue | undefined>
  : Record<string, QueryValue | undefined>;

/** The headers a route accepts: the `headers` schema's output, or a free-form record. */
export type RouteHeaders<TRoute> = TRoute extends { readonly headers: infer THeaders }
  ? THeaders extends object
    ? InferValidatorOutput<THeaders>
    : Record<string, string>
  : Record<string, string>;

/** The second argument of a treaty call: the query string and the headers. */
export interface RouteCallOptions<TRoute> {
  readonly query?: RouteQuery<TRoute>;
  readonly headers?: RouteHeaders<TRoute>;
}

/**
 * The response one route answers: the `response` schema's output, or the
 * union of a status map's outputs.
 *
 * A status map has no single success shape, so `data` is the union of every
 * status the route declares — the caller reads `status` to know which one
 * arrived. A route with no `response` schema answers `unknown`, which is what
 * an untyped route is.
 */
export type InferResponse<TRoute> = TRoute extends { readonly response: infer TResponse }
  ? TResponse extends object
    ? TResponse extends Readonly<Record<number, unknown>>
      ? { [K in keyof TResponse]: InferValidatorOutput<TResponse[K]> }[keyof TResponse]
      : InferValidatorOutput<TResponse>
    : unknown
  : unknown;

/**
 * The function one treaty leaf exposes.
 *
 * A route that declares a `body` schema takes the body first and the query and
 * headers second; a route without one takes only the query and headers. The
 * rule is uniform across methods, so a `GET` that declares a body — rare, but
 * legal — still takes it, rather than silently dropping a slot the route
 * declares.
 */
export type RouteMethodFn<TRoute> = TRoute extends { readonly body: infer TBody }
  ? TBody extends object
    ? (
        body: InferValidatorOutput<TBody>,
        options?: RouteCallOptions<TRoute>,
      ) => Promise<ClientResult<InferResponse<TRoute>>>
    : (options?: RouteCallOptions<TRoute>) => Promise<ClientResult<InferResponse<TRoute>>>
  : (options?: RouteCallOptions<TRoute>) => Promise<ClientResult<InferResponse<TRoute>>>;

/**
 * One route lowered into the call tree.
 *
 * A static segment becomes a property; a `:param` segment makes its node
 * callable with the route's parameters and returns the tree below it. A node
 * that is both — `client.users` has a `.get` and is callable with `{ id }` —
 * is the intersection of the two shapes, which is what lets one node carry
 * both a method and a parameter call.
 */
export type RouteToTreaty<TRoute> = TRoute extends { readonly path: infer TPath extends string }
  ? BuildNode<SplitPath<TPath>, TRoute>
  : {};

type BuildNode<TSegments extends readonly string[], TRoute> = TSegments extends readonly [
  infer THead extends string,
  ...infer TTail extends string[],
]
  ? THead extends `:${string}`
    ? (params: RouteParams<TRoute>) => BuildNode<TTail, TRoute>
    : { readonly [K in THead]: BuildNode<TTail, TRoute> }
  : {
      readonly [
        M in Lowercase<
          TRoute extends { readonly method: infer TMethod extends string } ? TMethod : string
        >
      ]: RouteMethodFn<TRoute>;
    };

/**
 * Folds a route map's routes into one intersected call tree.
 *
 * Two routes sharing a path merge their methods; two sharing a prefix merge
 * their children; a route under a parameter segment merges its callable node
 * with the sibling methods. The fold is over the tuple the generated map's
 * `as const` produces, so each route's method, path, and schemas stay literal
 * all the way down.
 */
type FoldRoutes<TRoutes extends readonly unknown[]> = TRoutes extends readonly [
  infer THead,
  ...infer TTail,
]
  ? RouteToTreaty<THead> & FoldRoutes<TTail>
  : {};

/**
 * The typed client for one route map: `client.users.get()`,
 * `client.users({ id: 2 }).get()`, `client.users.post({ name: "Ada" })`.
 *
 * A wrong method, path, or parameter is a TypeScript error: the tree only
 * ever contains the routes the map declares, with the parameter, body, query,
 * and response types their schemas infer. Calling a route the map does not
 * declare — a deleted route, a mistyped segment — has no property to call.
 */
export type Treaty<TMap extends RouteMapArtifact> = TMap["routes"] extends readonly unknown[]
  ? FoldRoutes<TMap["routes"]>
  : {};
