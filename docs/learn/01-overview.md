# 01 · Overview

**Use when:** you are new to AponiaJS and want a map of the framework before writing a feature.

An HTTP feature needs a place for its routes, business logic, and dependencies. AponiaJS organizes those pieces into controllers, providers, and modules. This chapter shows how they fit together in a TypeScript application on Bun.

## How it works

Consider a users endpoint. A controller receives the request and calls a service to look up the user. The service is a provider, which means the framework can supply it to the controller. A module groups the two and decides which providers other modules can use.

Decorators such as `@Module()`, `@Controller()`, and `@Get()` record their declarations through `reflect-metadata`. At startup, the platform lowers those declarations into immutable module, controller, and provider descriptors. The core checks the graph of module imports and resolves dependencies. The platform mounts the routes on its native HTTP runtime. The application can then listen for connections.

| Package                     | Owns                                                  |
| --------------------------- | ----------------------------------------------------- |
| `@aponiajs/common`          | Decorators, descriptors, tokens, and framework errors |
| `@aponiajs/core`            | The module graph and dependency injection             |
| `@aponiajs/platform-elysia` | Elysia routes, native plugins, and WebSockets         |

Each HTTP platform builds on `common` and `core`. The CLI defaults to Elysia, which the examples in this path use. Hono and H3 are also HTTP platforms. Nitro is a delivery adapter. See [HTTP platforms and delivery adapters](../platforms/adapters.md).

## Descriptors are public API

Applications can declare the same relationships as data. Use `defineModule` to describe a module directly, `defineController` to describe a controller, and the provider helpers to describe how the container supplies dependencies. This example registers a class provider with an empty list of constructor dependencies.

```ts
import { defineModule, provideClass } from "@aponiajs/common";

class UsersService {}

export const UsersModule = defineModule({
  id: "UsersModule",
  providers: [provideClass(UsersService, [])],
});
```

The chapters that follow use decorators. Both forms use the same graph and container. See [architecture and style](../build/architecture-and-style.md).

## Errors happen at boot

The graph checks module identities, import cycles, provider declarations, exports, and dependencies before the application listens. If a controller asks for a service its module cannot see, bootstrap throws `AponiaError` with the code `MISSING_PROVIDER`. Use the code to identify the failure. See [dependency injection failures](../build/dependency-injection.md#failures).

[Next · 02 · Install and generate](./02-install-and-generate.md)
