# 08 · Enhancers

**Use when:** one rule should apply to more than one route.

Several routes may need the same access rule, response processing, or error handling. Apply an enhancer to a controller or handler to share that behavior. The enhancer receives the route's execution context so it can act on the current request.

AponiaJS looks up the guard, interceptor, and filter classes named by route decorators through the controller's module. On Elysia, a compiled route uses these hooks.

| Kind             | Use it to                                 | Elysia hook                    |
| ---------------- | ----------------------------------------- | ------------------------------ |
| Guard            | Decide whether the request can continue.  | `beforeHandle`                 |
| Interceptor      | Run work before or after a handler.       | `beforeHandle` / `afterHandle` |
| Exception filter | Choose a response for a thrown exception. | Route-local `error` array      |

## Guard

A guard checks a condition before the handler runs. Create `src/users/users.guard.ts`. This example checks an `x-demo-role` header so you can see the guard accept and refuse requests. For authentication in an application, see the [authentication guide](../services/auth.md).

```ts
import { Injectable, type CanActivate, type ExecutionContext } from "@aponiajs/common";

@Injectable()
export class UsersGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest().request;
    return request.headers.get("x-demo-role") === "reader";
  }
}
```

`canActivate` can return a boolean or a `Promise<boolean>`. Returning `false` stops the handler and normally produces a `403` Problem Details response. A refusal or an exception thrown by the guard can reach a matching exception filter.

## Interceptor

Use an interceptor for work that surrounds a handler. The following interceptor places one performance mark before the handler and one after it. Save it as `src/users/timing.interceptor.ts`, add it to `providers` in `UsersModule`, and attach it to a route with `@UseInterceptors(TimingInterceptor)`. Import `UseInterceptors` from `@aponiajs/common`.

```ts
import { Injectable, type Interceptor, type ExecutionContext } from "@aponiajs/common";

@Injectable()
export class TimingInterceptor implements Interceptor {
  interceptBefore(): void {
    performance.mark("handler-start");
  }

  interceptAfter(_context: ExecutionContext, response: unknown): unknown {
    performance.mark("handler-end");
    return response;
  }
}
```

Use a guard to stop a request. `interceptBefore` runs work and lets the request continue on the old pipeline. On the single-pass pipeline (`singlePassPipeline: true`), a return value other than `undefined` short-circuits the request and replaces the handler result instead; see [Single-pass pipeline](../build/single-pass-pipeline.md). `interceptAfter` can replace the handler result. Returning `undefined` keeps the result as it is. On Elysia, an exception from a guard or the handler goes to the filters without running `interceptAfter`.

## Filter

Use a filter to turn an application exception into an HTTP response. This filter maps `UserMissingError` to a `404` response. Save the example as `src/users/user-missing.filter.ts` and add `UserMissingFilter` to `providers` in `UsersModule`. In the controller, import `UseFilters` from `@aponiajs/common` and both classes from the filter file. Attach `@UseFilters(UserMissingFilter)` and throw `UserMissingError` when the lookup fails.

```ts
import { Catch, Injectable, type ExceptionFilter } from "@aponiajs/common";

export class UserMissingError extends Error {}

@Catch(UserMissingError)
@Injectable()
export class UserMissingFilter implements ExceptionFilter {
  catch(): unknown {
    return new Response("No such user.", { status: 404 });
  }
}
```

`@Catch()` with arguments selects exception types using `instanceof`. An empty `@Catch()` matches any exception. The first filter that answers wins. A filter returns `undefined` or `null` to pass the exception to the next filter.

## Register enhancers as providers

Attach an enhancer to a controller class to cover every compiled route on that controller. Attach it to a method to cover that route alone. Register the class in `providers` where the controller's module can resolve it. A class outside that module's visibility fails startup with `MISSING_PROVIDER`.

To try the guard with the running users feature, create `src/users/users-list.controller.ts` with the code below. In `UsersModule`, import both classes. Add `UsersListController` to the existing `controllers` array and `UsersGuard` to `providers`.

```ts
import { Controller, Get, UseGuards } from "@aponiajs/common";
import { UsersGuard } from "./users.guard.ts";

@Controller("users")
@UseGuards(UsersGuard)
export class UsersListController {
  @Get()
  read(): string {
    return "read";
  }
}
```

Try the list route with and without the header.

```bash
curl -i http://localhost:3000/users
curl -i -H 'x-demo-role: reader' http://localhost:3000/users
```

The first request returns `403`. The second returns `200` with the body `read`.

Factory options can apply enhancers across the application. All guards run before the interceptor `interceptBefore` phases. Each group runs from application to controller to handler, and the `interceptAfter` phases run in reverse. Filters start at the handler and reach the application last. Routes mounted through `registerRoutes` or a custom `buildPlugin` use native hooks supplied by the callback or plugin and bypass compiled enhancers. See [execution enhancer order](../build/enhancers.md#order-and-precedence) and [routes mounted without a plan](../build/enhancers.md#routes-mounted-without-a-plan).

[Next · 09 · Files](./09-files.md) · [Execution enhancers](../build/enhancers.md)
