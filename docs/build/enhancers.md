# Execution Enhancers

Use an execution enhancer when behavior belongs around a controller method. A guard decides whether the request may reach the handler. An interceptor runs work before or after the handler. An exception filter turns a thrown value into a response. On Elysia, the platform attaches enhancers to per-route hooks and keeps the original compiled invoker, including a generated invoker when one is available.

## The three kinds

| Kind             | Contract          | Elysia hook                      | Purpose                                                          |
| ---------------- | ----------------- | -------------------------------- | ---------------------------------------------------------------- |
| Guard            | `CanActivate`     | `beforeHandle`                   | Permit or refuse the request.                                    |
| Interceptor      | `Interceptor`     | `beforeHandle` and `afterHandle` | Run work around the handler and optionally transform its result. |
| Exception filter | `ExceptionFilter` | Route-local `error` array        | Produce a response for an exception.                             |

The contracts come from `@aponiajs/common` and work across platforms.

```ts
interface CanActivate {
  canActivate(context: ExecutionContext): boolean | Promise<boolean>;
}

interface Interceptor {
  interceptBefore?(context: ExecutionContext): unknown;
  interceptAfter?(context: ExecutionContext, response: unknown): unknown;
}

interface ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): unknown;
}
```

`ExecutionContext` gives guards and interceptors access to the route, the controller method, and the request. Filters receive the shared `ArgumentsHost` contract. On an HTTP route, these accessors describe the current request.

| Member                        | Value                                              |
| ----------------------------- | -------------------------------------------------- |
| `getClass<T>()`               | The controller class.                              |
| `getHandler()`                | The controller's own method.                       |
| `getRoute()`                  | `{ method, path }`, with the joined route pattern. |
| `getContext()`                | The request's `RouteContext`.                      |
| `switchToHttp().getRequest()` | The same `RouteContext`.                           |
| `getType()`                   | `"http"` for an HTTP route.                        |

On Elysia, the pattern from `getRoute()` includes the controller and method paths but excludes the application-wide `prefix`. Use `getContext().request.url` when you need the incoming URL.

Use `Reflector` to read metadata from the controller or handler. The application provides it at boot. A local `Reflector` binding takes precedence in the module that declares it.

## Guards

A guard protects a route or a group of routes. Return `true` to continue or `false` to refuse the request. `canActivate()` can also return a `Promise<boolean>`. The guard below checks for a fixed demonstration header. See [Authentication and Authorization](../services/auth.md) for a bearer token guard.

```ts
import { Injectable, type CanActivate, type ExecutionContext } from "@aponiajs/common";

@Injectable()
class AuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    return context.switchToHttp().getRequest().headers.authorization === "Bearer secret";
  }
}
```

On Elysia, a refusal ends the request with RFC 9457 Problem Details, status `403`, and code `FORBIDDEN`. When the route has custom filters, the platform throws `httpErrors.forbidden("A guard refused this request.")` so a matching filter can answer first. An exception thrown by the guard also enters the route's error path. Throw a deliberate HTTP error if the route needs a different status, such as `401`.

## Interceptors

Use an interceptor to observe handler execution or transform its result. Implement the phases the interceptor needs.

- `interceptBefore` runs after the guards and before the handler. On the old
  pipeline the framework awaits it and ignores its return value. On the
  single-pass pipeline (`singlePassPipeline: true`) a return value other than
  `undefined` short-circuits the request: it replaces the handler result, the
  handler never runs, and `interceptAfter` still runs over the replacement
  value. See [Single-pass pipeline](./single-pass-pipeline.md). Use a guard
  when the request needs to be refused.
- `interceptAfter` receives the result and can return a replacement. Return `undefined` to keep the existing result. Values such as `null`, `false`, and `0` replace it. Each after phase receives the result of the previous phase.

This interceptor marks the start and end of a handler run and passes its result through.

```ts
import { Injectable, type Interceptor, type ExecutionContext } from "@aponiajs/common";

@Injectable()
class TimingInterceptor implements Interceptor {
  interceptBefore(): void {
    performance.mark("handler-start");
  }

  interceptAfter(_context: ExecutionContext, response: unknown): unknown {
    performance.mark("handler-end");
    return response;
  }
}
```

If either phase returns a promise, the framework awaits it. A thrown guard or handler exception skips `interceptAfter`. On Elysia, a direct guard refusal can still reach `interceptAfter` with the refusal result. The handler and `interceptBefore` phases are skipped in that case.

## Exception filters

Use a filter when an exception needs a route-specific response. List the error classes in `@Catch(...)`. The platform matches each class with `instanceof`. Omitting the decorator or calling `@Catch()` without arguments makes the filter eligible for any exception.

```ts
import { Catch, Injectable, type ExceptionFilter } from "@aponiajs/common";

class UserMissingError extends Error {}

@Catch(UserMissingError)
@Injectable()
class UserMissingFilter implements ExceptionFilter {
  catch(): unknown {
    return new Response("No such user.", { status: 404 });
  }
}
```

`UserMissingFilter` sends `404` and the body `No such user.` when a matching route throws `UserMissingError`. The platform awaits an asynchronous `catch()`. The first filter to return a response wins. `undefined` and `null` pass the exception to the next filter. Values such as `false`, `0`, and `""` count as responses. If a filter throws, the system logger reports the failure under `ExceptionsHandler` and the next entry handles the original exception.

### The default filter

Every route mounted from an Elysia route plan ends its error chain with the default Problem Details mapping. The mapping reports unhandled failures under `ExceptionsHandler` and sends `500` with media type `application/problem+json` and a fixed detail. The response omits the stack and cause.

The mapping lets Elysia preserve a validation `422`, a parse `400`, a `t.Transform` decode failure, or a response already chosen through Elysia's status handling. It also declines an error with a numeric `status` or a `toResponse()` method, including `HttpError`. A declared filter gets the first chance to respond whenever its `@Catch()` matches. That includes validation failures, `HttpError`, and guard refusals. Add a filter for the errors you want to customize. The default mapping stays in the chain as the fallback. See [Errors](../learn/11-errors.md).

## Routes mounted without a plan

Use a decorated controller or `defineControllerRoutes()` when a route needs compiled enhancers. Elysia offers two paths where the route author owns the native hooks.

| Mount path                                                            | Route ownership                                                                  |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `controller(...)` or `defineController(..., { registerRoutes })`      | The callback receives Elysia and registers its own native routes.                |
| A controller definition's `buildPlugin` used outside application boot | The plugin mounts the declared validators and runs without container resolution. |

On either path, the compiled route and application-wide enhancers and the default Problem Details mapping are absent. Elysia uses its native error handling. An unhandled failure can return a native `500` with the exception message. See [Native Plugins](../platforms/native-plugins.md).

## Declaring enhancers

Register the enhancer class as a provider so the container can inject its dependencies. Attach the class to the whole controller, to one route, or to the application according to where the behavior belongs.

### Decorators

Apply `@UseGuards()`, `@UseInterceptors()`, and `@UseFilters()` to a controller or method. Declare `@Catch()` on the filter class so its matching rules follow it to each route.

```ts
import {
  Catch,
  Controller,
  Get,
  Injectable,
  Module,
  UseFilters,
  UseGuards,
  UseInterceptors,
  type CanActivate,
  type Interceptor,
  type ExceptionFilter,
  type ExecutionContext,
} from "@aponiajs/common";

class UserMissingError extends Error {}

@Injectable()
class AuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    return context.getContext().headers.authorization === "Bearer secret";
  }
}

@Injectable()
class TimingInterceptor implements Interceptor {
  interceptBefore(): void {}

  interceptAfter(_context: ExecutionContext, response: unknown): unknown {
    return response;
  }
}

@Catch(UserMissingError)
@Injectable()
class UserMissingFilter implements ExceptionFilter {
  catch(): unknown {
    return new Response("No such user.", { status: 404 });
  }
}

@Controller("users")
@UseGuards(AuthGuard)
@UseInterceptors(TimingInterceptor)
export class UsersController {
  @Get(":id")
  @UseFilters(UserMissingFilter)
  read(): string {
    throw new UserMissingError("no such user");
  }
}

@Module({
  controllers: [UsersController],
  providers: [AuthGuard, TimingInterceptor, UserMissingFilter],
})
export class UsersModule {}
```

With `UsersModule` mounted, `GET /users/42` without the demonstration header receives `403`. A request with `Authorization: Bearer secret` reaches `read()` and receives the filter's `404`. Passing no class or an invalid value to an enhancer decorator throws `TypeError` when the declaration is evaluated.

### Declared plans

If you declare a controller as data, put its local enhancer classes in the plan. The platform combines the plan with the application's registrations when it mounts the route. This alternate `UsersModule` descriptor attaches `AuthGuard` to `read()`.

```ts
import { defineModule, provideClass } from "@aponiajs/common";
import { defineControllerRoutes } from "@aponiajs/platform-elysia";

export const UsersModule = defineModule({
  id: "UsersModule",
  providers: [provideClass(AuthGuard, [])],
  controllers: [
    defineControllerRoutes(UsersController, {
      path: "/users",
      routes: [
        {
          method: "GET",
          path: ":id",
          propertyKey: "read",
          guards: [AuthGuard],
        },
      ],
    }),
  ],
});
```

### Global enhancers

Pass enhancers to `AponiaFactory.create()` to apply them to every route mounted from a plan. Classes supplied as factory options resolve through the root module.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";

const application = await AponiaFactory.create(AppModule, {
  guards: [ThrottleGuard],
  interceptors: [LoggingInterceptor],
  filters: [AuditFilter],
});
```

You can also call `useGlobalGuards()`, `useGlobalInterceptors()`, `useGlobalPipes()`, and `useGlobalFilters()` on the returned application on every platform: Elysia, Hono, H3, Node, and Deno share the same application surface. Call these methods before serving traffic. The ordinary factory mounts eagerly, so `init()` applies the recorded changes by running the boot once with merged options. Factory options apply during the initial boot. See [Deferred test initialization](./testing.md#testing-modules-with-testcreatetestingmodule) for configuring a compiled test module before its first mount.

### Application-level tokens

Use `APP_GUARD`, `APP_INTERCEPTOR`, `APP_FILTER`, or `APP_PIPE` from `@aponiajs/common` when the module that owns an enhancer should register it for the whole application. Each provider can supply one enhancer or an ordered array. A class entry resolves in the module declaring the token. In this example, `AppModule` makes its guard and filter global.

```ts
import { APP_FILTER, APP_GUARD, Module } from "@aponiajs/common";

@Module({
  providers: [
    AuditFilter,
    AuthGuard,
    { provide: APP_GUARD, useValue: AuthGuard },
    { provide: APP_FILTER, useValue: [AuditFilter] },
  ],
})
export class AppModule {}
```

The platform collects these registrations in graph order and provider declaration order. An array expands in place. Repeated registrations each run, even when they share a singleton instance. An enhancer registered under its own token can also be injected by that token. Looking up an `APP_*` token with `application.get()` or `ModuleRef.get()` raises `MISSING_PROVIDER` with `pseudoProvider: true` in its details. A class entry that the declaring module cannot resolve fails at boot with `MISSING_PROVIDER`. Factory options enter the global list first, followed by the token registrations.

For a request-scoped global guard, use `{ provide: APP_GUARD, useClass: AuthGuard, scope: Scope.REQUEST }`. Import `Scope` from `@aponiajs/common`. A guard that depends on a request-scoped provider also resolves per request. Every platform resolves the exact provider record in its declaring module, so the guard can use that module's private providers. A scoped factory must return at least one guard. An empty result refuses with `403`. This path works with or without `RequestContextModule`.

## Order and precedence

Choose the registration scope to control where the enhancer runs. The global and controller entries apply before a method adds its own checks. Inside each scope, the framework follows declaration order.

| Phase             | Order                                                                             |
| ----------------- | --------------------------------------------------------------------------------- |
| Guards            | Global, controller, method.                                                       |
| `interceptBefore` | Global, controller, method.                                                       |
| `interceptAfter`  | The entire before list in reverse order.                                          |
| Filters           | Method, controller, global, default. The first matching filter that answers wins. |

On Elysia, guards and before phases run in one compiled `beforeHandle` hook, with all guards first. Reversing the after list allows each interceptor's phases to surround the phases declared inside it.

## Run order

A successful request runs through these stages.

1. Route middleware (`AponiaMiddleware`) runs in configured order. It can inspect or short-circuit the request.
2. Guards determine whether the request proceeds.
3. Interceptor `interceptBefore` phases run.
4. Pipes (`PipeTransform`, `@UsePipes()`) transform or validate bound parameters.
5. The controller handler runs.
6. Interceptor `interceptAfter` phases process the result in reverse order.

On the error path, matching exception filters run in precedence order. The default Problem Details mapping runs last when the earlier filters decline.

Use `AponiaFactory.create(AppModule, { pipes: [UpperCasePipe] })` to run a pipe before controller, method, and parameter pipes. Global pipes cover body, query, route parameters, headers, and cookies. The platform resolves a factory-provided pipe class through the root module. A class the root cannot resolve fails with `MISSING_PROVIDER`. A supplied pipe instance is used directly.

## Resolution

The container resolves a controller or route enhancer in the controller's module. Register it there or export it from a module that the controller's module imports. Factory options resolve through the root, and `APP_*` entries resolve through their declaring module. A missing or unreachable class fails with `MISSING_PROVIDER` during mounting. See [Dependency Injection](./dependency-injection.md).

Singleton instances are shared across routes. Every platform resolves a guard, interceptor, or filter in the current request when the enhancer itself or one of its dependencies is request-scoped. The controller and its enhancers share that request scope. The platform calls the phases present on the resolved instance, including interceptor phases defined as class fields.

Configure WebSocket handshake guards in the gateway options. Gateway handlers do not run HTTP interceptor decorators. On Elysia, a gateway class can declare `@UseFilters()` for message failures. The filter's host reports `"ws"` from `getType()`. A value returned by the filter answers under the subscribed event. A filter that declines leaves the standard exception frame. See [WebSocket Gateways](../platforms/websockets.md).

## Deviations from Nest

| Migrating code that uses                                   | AponiaJS API                                                                                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `CallHandler`, `next.handle()`, or RxJS response operators | Move setup to `interceptBefore()` and result mapping to `interceptAfter()`. Elysia can then compile the handler directly.                   |
| Interceptor short-circuiting                               | Use a guard for refusal or route middleware for an early response.                                                                          |
| `useGlobalGuards()` and the other global enhancer methods  | Configure the surface before serving traffic. `init()` applies the options.                                                                 |
| Automatic enhancer construction                            | Register the enhancer class as a provider with the appropriate module visibility.                                                           |
| `ArgumentsHost` transport switching                        | Use the shared host and check `getType()` for the dispatch being handled. `switchToHttp().getRequest()` returns `RouteContext`.             |
| Nest middleware and pipe bindings                          | Register `AponiaMiddleware` with the module's `configure(consumer)` and bind `PipeTransform` through parameter decorators or `@UsePipes()`. |

## In this repository

Run `bun test packages/platform-elysia/src/route-enhancers.spec.ts packages/platform-elysia/src/application-enhancers.spec.ts packages/platform-elysia/src/request-scoped-enhancers.spec.ts` to verify order, global bindings, and request lifetimes. The platform also has focused cases for [guards](../../packages/platform-elysia/src/guards.spec.ts), [interceptors](../../packages/platform-elysia/src/interceptors.spec.ts), [filters](../../packages/platform-elysia/src/exception-filters.spec.ts), and [routes mounted without a plan](../../packages/platform-elysia/src/unmounted-route-enhancers.spec.ts). The common package covers [decorator declarations](../../packages/common/src/enhancers/enhancer-decorators.spec.ts).

See the [Elysia package](../../packages/platform-elysia/README.md) and the [Enhancers walkthrough](../learn/08-enhancers.md).
