import type {
  ClassToken,
  ExecutionContext,
  HttpArgumentsHost,
  RequestMethod,
  RpcArgumentsHost,
  RouteContext,
  WsArgumentsHost,
} from "@aponiajs/common";

/**
 * The class identity guards read for the GraphQL endpoint.
 *
 * The endpoint is a request policy, not a mounted route, so no controller
 * owns it; the endpoint names itself as the class a guard's metadata lookup
 * reads.
 */
export class GraphQLRequest {}

/** The handler identity guards read for the GraphQL endpoint. */
export function graphqlRequestHandler(this: void): void {}

/**
 * The `ExecutionContext` a guard declared for the GraphQL endpoint runs with.
 *
 * It carries the same shape a route's context carries — the class, handler,
 * and mounted `{ method, path }` beside the request — so a guard written
 * against routes (`AuthGuard`, `RolesGuard`, a custom guard) runs unchanged
 * on the endpoint. A guard that writes `user` or `session` onto the request
 * writes onto the context the policy hands Yoga, so resolvers read it back
 * through the merged Yoga context.
 *
 * @internal
 */
export class GraphQLExecutionContext implements ExecutionContext, HttpArgumentsHost {
  readonly #request: RouteContext;
  readonly #route: Readonly<{ readonly method: RequestMethod; readonly path: string }>;

  constructor(request: RouteContext, method: RequestMethod, path: string) {
    this.#request = request;
    this.#route = Object.freeze({ method, path });
  }

  getClass<T>(): ClassToken<T> {
    return GraphQLRequest as unknown as ClassToken<T>;
  }

  getHandler(): (...arguments_: never[]) => unknown {
    return graphqlRequestHandler;
  }

  getRoute(): Readonly<{ readonly method: RequestMethod; readonly path: string }> {
    return this.#route;
  }

  getContext<T = RouteContext>(): T {
    return this.#request as unknown as T;
  }

  getRequest<T = unknown>(): T {
    return this.#request as unknown as T;
  }

  getType(): "http" {
    return "http";
  }

  switchToHttp(): this {
    return this;
  }

  switchToRpc(): RpcArgumentsHost {
    const context = this.#request;
    return Object.freeze({
      getData: <T = unknown>(): T => (context as unknown as { readonly body?: T }).body as T,
      getContext: <T = unknown>(): T => context as unknown as T,
    });
  }

  switchToWs(): WsArgumentsHost {
    const context = this.#request;
    return Object.freeze({
      getClient: <T = unknown>(): T => undefined as unknown as T,
      getData: <T = unknown>(): T => (context as unknown as { readonly body?: T }).body as T,
      getPattern: (): string => "",
    });
  }
}
