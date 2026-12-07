# 04 · Providers and injection

**Use when:** a controller or service needs another object supplied to it.

Controllers often need services, and services may depend on other services or configuration. Register those dependencies as providers so the container can create them and supply the instances wherever a module can resolve them.

## Class providers

A users controller needs a service to find users. Create `src/users/users.service.ts` with this first implementation. It returns a fixed name with the requested ID so you can exercise the route without a database.

```ts
import { Injectable } from "@aponiajs/common";

@Injectable()
export class UsersService {
  findOne(id: string) {
    return { id, name: "Ada" };
  }
}
```

In `src/users/users.module.ts`, import `UsersService` from `./users.service.ts` and add it to both `providers` and `exports` as shown in [chapter 03](./03-modules.md). The provider registration uses the class itself as the token, which is the value the container uses to look up a dependency. In the next chapter, the controller names `UsersService` in its constructor to receive the instance.

`@Injectable()` lets TypeScript emit the metadata the container uses to read a service's constructor parameter types. The module's `providers` array handles registration. If the container cannot infer constructor dependencies, bootstrap can throw `UNRESOLVED_CONSTRUCTOR_DEPENDENCIES`. A declared dependency the module cannot resolve fails with `MISSING_PROVIDER`.

## Tokens

A string setting needs a runtime identifier. Here `APP_NAME` identifies a ready value and a factory uses it to build a greeting. The configuration module exports `GREETING` so an importing module can inject it. This example is independent of the users service.

```ts
import {
  Inject,
  Injectable,
  Module,
  createToken,
  provideFactory,
  provideValue,
} from "@aponiajs/common";

export const APP_NAME = createToken<string>("APP_NAME");
export const GREETING = createToken<string>("GREETING");

@Module({
  providers: [
    provideValue(APP_NAME, "my-api"),
    provideFactory(GREETING, [APP_NAME], (name) => `Hello from ${name}`),
  ],
  exports: [GREETING],
})
export class ConfigModule {}

@Injectable()
export class GreetingService {
  constructor(@Inject(GREETING) private readonly greeting: string) {}

  read(): string {
    return this.greeting;
  }
}
```

To use `GreetingService`, register it in a module that imports `ConfigModule`. Calling `read()` on the resolved service returns `Hello from my-api`. The parameter decorator supplies the runtime token and the `string` annotation supplies the TypeScript type.

| Helper                                   | What the container supplies       |
| ---------------------------------------- | --------------------------------- |
| `provideValue(token, value)`             | The value you pass                |
| `provideFactory(token, inject, factory)` | The factory result                |
| `provideClass(Class, inject)`            | An instance under the class token |
| `provideClass(token, Class, inject)`     | An instance under a named token   |
| `provideAlias(token, target)`            | The instance at the target token  |

## Scopes

A scope determines when the container creates a new instance. The default fits providers such as `UsersService`, which can serve many requests through one instance.

| Scope             | Lifetime                       |
| ----------------- | ------------------------------ |
| `Scope.DEFAULT`   | One instance per owning module |
| `Scope.REQUEST`   | One instance per request       |
| `Scope.TRANSIENT` | A new instance per resolution  |

Set request scope when a provider keeps state for one request. A consumer that depends on a request-scoped provider also becomes request-scoped. Resolving a request-scoped provider without an active request context can throw `MISSING_REQUEST_CONTEXT`. See [provider scopes](../build/dependency-injection.md#scopes).

```ts
import { Injectable, Scope } from "@aponiajs/common";

@Injectable({ scope: Scope.REQUEST })
export class RequestScopedLogger {}
```

## Global modules and circular references

Use the [module visibility rules](./03-modules.md#visibility) to decide when to export a provider or share it through a global module. The container's `get()` resolves from the root module. The platform has a separate internal resolver for arbitrary modules.

If two dependencies must point to each other, `forwardRef()` defers the reference. See [circular dependencies](../build/dependency-injection.md#circular-dependencies) for the module and provider forms. The next chapter verifies the users service by calling the route that injects it.

[Next · 05 · Controllers and routes](./05-controllers-and-routes.md) · [Dependency injection](../build/dependency-injection.md)
