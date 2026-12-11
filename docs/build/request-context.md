# Request Context

Use request context when a service needs the current request or a correlation ID. `RequestContextModule` creates a store for each HTTP request with `AsyncLocalStorage` from `node:async_hooks`. A service can read the store across asynchronous calls without adding request parameters to every method between the controller and the service.

## Enabling it

Import `RequestContextModule.forRoot()` from `@aponiajs/core`. The platform reads or generates a request ID, opens the store, and echoes the ID on the response by default.

```ts
import { Module } from "@aponiajs/common";
import { RequestContextModule } from "@aponiajs/core";

@Module({
  imports: [RequestContextModule.forRoot()],
})
export class AppModule {}
```

The module exports `RequestContextService`. The module that injects the service must import the registration or receive the export through its imports. If the root imports the registration, the root's own providers can inject it. Feature modules follow the same [provider visibility rules](./dependency-injection.md).

Elysia installs the registration in its own request pipeline; Hono, H3, Node, and Deno install it in the shared core bootstrap pipeline. Nitro uses the pipeline of the application it wraps. Without a registration, the platform skips the correlation header and the `AsyncLocalStorage` store.

Use one registration per application. Calls with the same header name after lowercase normalization reuse the same module, service, and store within the process. The first call determines `generate` and `echo`. This lets modules such as `AuthModule` and `TenantModule` reuse the default registration. Different headers create separate stores under one service token, so a module that sees both exports can fail to resolve `RequestContextService` with `AMBIGUOUS_PROVIDER`. The platform can discover a registration inside an imported module even when an intermediate module keeps the service private.

## Reading the context in services

Call `current()` when the service can also run during startup or in a background job. The method returns the context in the current async chain or `undefined` when the chain has no store. A service can use optional access to support both cases.

```ts
import { Injectable } from "@aponiajs/common";
import { RequestContextService } from "@aponiajs/core";

@Injectable()
export class OrderService {
  constructor(private readonly context: RequestContextService) {}

  processOrder() {
    const current = this.context.current();

    const requestId = current?.requestId;
    const request = current?.request;

    return { requestId, url: request?.url };
  }
}
```

During a request, `processOrder()` returns its correlation ID and URL. Use the scoped accessor when access must end at the response boundary, including for work that inherits the asynchronous store.

### The safe accessor

`scoped()` returns a `Scoped<RequestContext>` handle. It throws `MISSING_REQUEST_CONTEXT` if there is no store. The platform opens the lifetime at request entry and releases it at the end of request handling. An async task that inherited the store can still read it with `current()` after that point. Calling `scoped()` in such a task, reading a captured handle, or resolving a request-scoped provider with the ended context throws `STALE_LIFETIME`.

```ts
import { Injectable } from "@aponiajs/common";
import { RequestContextService } from "@aponiajs/core";

@Injectable()
export class AuditService {
  constructor(private readonly context: RequestContextService) {}

  record(): string {
    return this.context.scoped().get().requestId;
  }
}
```

`release()` ends the lifetime and is idempotent. The lifetime check also protects the container's request cache from reuse after the response. See [Compiler invariants](./invariants.md).

## Stashing values with injection tokens

Use a shared `InjectionToken<T>` when a guard or interceptor produces a value that a downstream service needs. `RequestContext.set()` saves the value for the current request. `RequestContext.get()` returns the value typed by the same token, or `undefined` before the value has been set.

```ts
import { createToken, type CanActivate, Injectable } from "@aponiajs/common";
import { RequestContextService } from "@aponiajs/core";

export const CURRENT_USER = createToken<{ id: string; role: string }>("auth.user");

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly context: RequestContextService) {}

  canActivate(): boolean {
    const current = this.context.current();
    current?.set(CURRENT_USER, { id: "user-42", role: "admin" });
    return true;
  }
}

@Injectable()
export class ProfileService {
  constructor(private readonly context: RequestContextService) {}

  getProfile() {
    const user = this.context.current()?.get(CURRENT_USER);
    return user;
  }
}
```

The guard uses a fixed identity to demonstrate storage. When the guard runs on the request, `getProfile()` can read that identity. Each request has its own values, so another request reading the same token sees only its own entry. See [Declaring enhancers](./enhancers.md#declaring-enhancers).

## Options

Pass a `RequestContextModuleOptions` object to `forRoot()` to use a header name already configured at your gateway or to supply a generator.

```ts
RequestContextModule.forRoot({
  header: "x-correlation-id",
  generate: () => crypto.randomUUID(),
  echo: true,
});
```

| Option     | Type           | Default                         | Behavior                                                                                             |
| ---------- | -------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `header`   | `string`       | `"x-request-id"`                | Names the request header to read and the response header to echo. The framework lowercases the name. |
| `generate` | `() => string` | `randomUUID` from `node:crypto` | Supplies an ID for a missing, empty, or invalid incoming value.                                      |
| `echo`     | `boolean`      | `true`                          | Echoes the resolved ID when enabled. Set `false` to keep the ID available only in the store.         |

### Header sanitization and security

The registration rejects control characters, then trims surrounding whitespace. The trimmed ID must contain 1 to 255 printable ASCII characters from `0x21` (`!`) through `0x7E` (`~`), so a space inside the ID causes rejection. A missing or rejected header is replaced with a generated ID.

## Deliberate scope and boundaries

| Concern             | Contract                                                                                                                                                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider lifetime   | With the module enabled, the ambient context supplies the key for `Scope.REQUEST` resolution. A request-scoped provider is cached for that request. The platforms can also resolve scoped HTTP providers without this module. |
| Error responses     | The platform sets the correlation header within the request lifecycle. The header remains available on error responses, including a default `500` Problem Details response.                                                   |
| Concurrent requests | Each asynchronous request gets its own store and its own values.                                                                                                                                                              |

Run `bun test packages/core/src/hooks/request-context.spec.ts packages/platform-elysia/src/request-context/request-context.spec.ts` to verify request isolation and correlation behavior. See the [core package](../../packages/core/README.md) and [dependency injection guide](./dependency-injection.md).
