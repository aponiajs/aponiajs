# Dependency Injection

Use dependency injection to give a controller or service the dependencies its constructor declares. Modules own providers and control who can see them. This guide explains registration, lookup, and lifetimes. For an introduction to organizing a feature, start with [Modules](../learn/03-modules.md).

## Providers

A provider tells the container how to supply a dependency. Register a class in `providers` to make the class itself the token. The container then constructs it with its declared dependencies.

```ts
import { Injectable, Module } from "@aponiajs/common";

@Injectable()
export class UserService {}

@Module({ providers: [UserService] })
export class UserModule {}
```

`UserService` is now available for constructor injection inside `UserModule`. `@Injectable()` makes TypeScript emit constructor type metadata and can declare provider scope. A class with required constructor arguments needs readable metadata, explicit `@Inject()` tokens, or an explicit dependency list in a provider descriptor. Missing constructor metadata can fail boot with `UNRESOLVED_CONSTRUCTOR_DEPENDENCIES`.

| To provide                      | Use                                                                      | How the container resolves it                                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| An existing value               | `provideValue(APP_NAME, "my-api")`                                       | Returns the value supplied at registration.                                                                                   |
| A computed value                | ``provideFactory(GREETING, [APP_NAME], (name) => `Hello from ${name}`)`` | Resolves the listed tokens and calls the factory with their values in order.                                                  |
| A class under its own token     | `provideClass(UserService, [GREETING])`                                  | Constructs the class with the listed dependencies.                                                                            |
| A class under an explicit token | `provideClass(USERS_REPOSITORY, SqlUsersRepository, [Database])`         | Constructs the class when a consumer injects `USERS_REPOSITORY`. A lookup by `SqlUsersRepository` needs its own registration. |
| A second name for a provider    | `provideAlias(LEGACY_GREETING, GREETING)`                                | Follows the alias to the target token.                                                                                        |

You can use these helpers in `@Module()` or `defineModule()`. Both also accept provider objects with `provide` and one of `useClass`, `useValue`, `useFactory`, or `useExisting`. `inject` supplies explicit dependencies where applicable. With a decorated module, a `useClass` entry can infer dependencies when `inject` is omitted. In a hand-written descriptor, supply `inject` explicitly because `defineModule` consumes the declarations directly.

An async singleton factory can return a Promise. The managed boot awaits it before constructing consumers. If the container encounters a Promise on a synchronous resolution path, it raises `ASYNC_PROVIDER_RESOLUTION`.

## Tokens

A token identifies the value a constructor receives. Use a class as its own token. To inject a value such as a string or an object described by a TypeScript interface, create a token and name it with `@Inject()`.

```ts
import { Controller, Get, Inject, Module, createToken, provideValue } from "@aponiajs/common";

export const APP_NAME = createToken<string>("APP_NAME");

@Controller()
export class AppController {
  constructor(@Inject(APP_NAME) private readonly appName: string) {}

  @Get()
  getName(): string {
    return this.appName;
  }
}

@Module({ controllers: [AppController], providers: [provideValue(APP_NAME, "my-api")] })
export class AppModule {}
```

`GET /` returns `my-api`. The token is frozen and unique. Its description appears in diagnostics, and creating a second token with the same description gives it a separate identity.

A subclass without its own constructor uses the parent's constructor metadata and `@Inject()` declarations. When the subclass declares its own constructor, its own metadata takes precedence. Each metadata source it omits can fall back to the corresponding parent metadata. Decorate an intentionally missing dependency with `@Optional()` to receive `undefined` on `MISSING_PROVIDER`. `AMBIGUOUS_PROVIDER` still fails resolution.

## Visibility

Export a token when another module needs it. The consuming module imports the module that exports the token. In this example, `AccountModule` can resolve `UserService`, while `PasswordHasher` stays private to `UserModule`.

```ts
import { Module } from "@aponiajs/common";
import { AccountController } from "./account.controller.ts";
import { PasswordHasher } from "./password-hasher.ts";
import { UserService } from "./user.service.ts";

@Module({
  providers: [UserService, PasswordHasher],
  exports: [UserService],
})
export class UserModule {}

@Module({ imports: [UserModule], controllers: [AccountController] })
export class AccountModule {}
```

Resolution begins with the consumer's own providers, follows module exports, and uses predefined providers as a fallback. When two imports resolve the same token to different declaring modules, lookup raises `AMBIGUOUS_PROVIDER`. Both imports can re-export one shared provider. `application.get` starts its lookup at the root module, so a provider visible inside a feature can still be unavailable from the application object.

## Configurable modules

A library that needs options should let its caller register them as a literal or create them from other providers. `ConfigurableModuleBuilder` generates both methods and a common token. In this example, `setClassMethodName("forRoot")` produces `forRoot` and `forRootAsync`. `setFactoryMethodName("create")` sets the method that an options factory class implements.

```ts
import { ConfigurableModuleBuilder, Inject, Injectable, Module } from "@aponiajs/common";

export interface GreetingOptions {
  readonly prefix: string;
  readonly isGlobal?: boolean;
}

const { ConfigurableModuleClass, MODULE_OPTIONS_TOKEN } = new ConfigurableModuleBuilder<
  GreetingOptions,
  "forRoot",
  "create",
  { readonly isGlobal: boolean }
>()
  .setClassMethodName("forRoot")
  .setFactoryMethodName("create")
  .setExtras({ isGlobal: false }, (definition, extras) => ({
    ...definition,
    global: extras.isGlobal,
  }))
  .build();

@Injectable()
export class GreetingService {
  constructor(@Inject(MODULE_OPTIONS_TOKEN) readonly options: GreetingOptions) {}
}

@Module({ providers: [GreetingService], exports: [GreetingService] })
export class GreetingModule extends ConfigurableModuleClass {}
```

Import the configured module just as you import a feature module.

```ts
@Module({ imports: [GreetingModule.forRoot({ prefix: "hello" })] })
export class AppModule {}
```

`GreetingService` receives `{ prefix: "hello" }`. `setExtras` lets the caller configure the generated `DynamicModule`, for example by setting `global`, without adding those fields to the injected options. The builder also exposes `OPTIONS_TYPE` and `ASYNC_OPTIONS_TYPE` for the registration signatures. `extraProviders` adds providers specific to a registration. `forFeature` creates a named feature registration for an existing module.

| Async option  | Where the options come from                                           |
| ------------- | --------------------------------------------------------------------- |
| `useFactory`  | A function called with its `inject` dependencies.                     |
| `useClass`    | The configured factory method on a class registered for this purpose. |
| `useExisting` | The configured factory method on an existing provider.                |

Each form may return options or a Promise. Boot awaits the result before it resolves consumers of `MODULE_OPTIONS_TOKEN`. If a factory rejects, its error rejects boot. See [Library authoring](../tooling/libraries.md) for the package workflow.

## Scopes

Choose a provider's scope according to how long its instance should be shared. Set it in `@Injectable({ scope: ... })` or in the trailing options to a descriptor helper, such as `provideClass(UniqueIdGenerator, [], { scope: Scope.TRANSIENT })`.

| Scope                   | Lifetime                                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `Scope.DEFAULT` (`0`)   | One instance per provider in its owning module.                                                                  |
| `Scope.REQUEST` (`2`)   | One instance per active request context. Outside a request context, resolution raises `MISSING_REQUEST_CONTEXT`. |
| `Scope.TRANSIENT` (`1`) | One fresh instance per injection or resolution.                                                                  |

Request scope follows the constructor dependency chain. A singleton provider or controller that reaches a request-scoped dependency becomes request-scoped. A transient provider keeps its own lifetime and still requires the request context for that dependency. A [durable request scope](./migrating-from-nest.md#injection-scopes) can share an instance under a parent context id.

### Request-scoped controllers

A controller can hold request-local state on the instance when its effective scope is `Scope.REQUEST`. Set it explicitly with `@Injectable()` beside `@Controller()`, or let the scope follow a request-scoped dependency. In the following Elysia example, `RequestContextModule` provides `RequestContextService` and the ambient request context.

```ts
import { Controller, Get, Injectable, Module, Scope } from "@aponiajs/common";
import { RequestContextModule, RequestContextService } from "@aponiajs/platform-elysia";

@Injectable({ scope: Scope.REQUEST })
@Controller("cart")
export class CartController {
  constructor(private readonly requestContext: RequestContextService) {}

  @Get()
  read() {
    return this.requestContext.current()?.requestId;
  }
}

@Module({ imports: [RequestContextModule.forRoot()], controllers: [CartController] })
export class AppModule {}
```

A request to `GET /cart` with `x-request-id: cart-123` reads the id `cart-123`. The next request receives a different controller instance. See [Request context](./request-context.md) for registration and header options.

Declare a request-scoped controller with route decorators or route plans. A registration callback and a message pattern each capture one instance, so Elysia rejects them with `INVALID_CONTROLLER`. `strictCodegen` rejects request-scoped controllers with `UNSAFE_CODE_GENERATION` because a generated invoker also captures one instance. An Elysia gateway with effective request scope binds one instance per socket and skips the boot-time `afterInit` hook. Its connection, message, and disconnection handlers share the socket's instance. The handshake uses a separate instance.

## Global Modules

When many features need the same provider, a global module can share it across the graph. Mark the module with `@Global()` and export the providers you want other modules to see. The root or one of its reachable modules still needs to import the global module.

```ts
import { Global, Module } from "@aponiajs/common";
import { DatabaseService } from "./database.service.ts";

@Global()
@Module({
  providers: [DatabaseService],
  exports: [DatabaseService],
})
export class DatabaseModule {}
```

After `DatabaseModule` enters the graph, features can inject `DatabaseService` without importing that module individually. Set `global: true` in `defineModule()` for the descriptor form.

## Circular Dependencies

If two modules already import one another, wrap the import on each side with `forwardRef(() => OtherModule)`. For two providers that depend on one another, use `@Inject(forwardRef(() => OtherService))` on both constructor parameters. Annotate each parameter with a type alias so emitted constructor metadata does not look up the imported class during module evaluation.

```ts
import { Inject, Injectable, forwardRef } from "@aponiajs/common";
import { AuthService } from "./auth.service.ts";

type AuthDependency = AuthService;

@Injectable()
export class UserService {
  constructor(
    @Inject(forwardRef(() => AuthService))
    private readonly authService: AuthDependency,
  ) {}
}
```

The container supplies a lazy proxy when it reaches a declared circular provider dependency. Use that dependency after both providers have finished construction. An unresolved module cycle raises `MODULE_CYCLE`, and a provider cycle without a lazy resolution path raises `PROVIDER_CYCLE`.

## Module references

Sometimes the caller learns the token only at runtime. Inject `ModuleRef` to resolve from the receiving module. Use `get` for ordinary lookups and `resolve` to use an explicit context id or create a fresh one. Use `create` with a visible class provider to construct a fresh instance without replacing the cache.

```ts
import { Injectable, ModuleRef, type Token } from "@aponiajs/common";

@Injectable()
class PluginHost {
  constructor(private readonly moduleRef: ModuleRef) {}

  read<T>(token: Token<T>): T {
    return this.moduleRef.get(token);
  }

  own<T>(token: Token<T>): T {
    return this.moduleRef.create(token);
  }
}
```

`read` performs the usual lookup for the token. `own` lets the caller manage a fresh class instance, for example a plugin worker. Pass the same context id to `resolve` when callers should share a request sub-tree. To create a request-scoped class, call `create` within an active request or pass a context id. See [Module reference options](./migrating-from-nest.md#module-reference).

## Failures

Boot compiles the module graph and validates dependencies before opening a listener. Catch `AponiaError` and inspect its stable `code` and frozen `details` when diagnosing a failed boot. A connected WebSocket client receives message failures through the gateway's `exception` envelope. See [Errors](../learn/11-errors.md) and [WebSocket gateways](../platforms/websockets.md) for transport behavior.

| Code                                  | What failed                                                                      |
| ------------------------------------- | -------------------------------------------------------------------------------- |
| `MODULE_CYCLE`                        | The module graph contains an unresolved cycle.                                   |
| `DUPLICATE_MODULE`                    | Two module definitions share an identity.                                        |
| `DUPLICATE_PROVIDER`                  | A module declares an ordinary provider token twice.                              |
| `INVALID_EXPORT`                      | A module exports a token it cannot resolve.                                      |
| `AMBIGUOUS_PROVIDER`                  | The imports resolve one token to distinct providers.                             |
| `MISSING_PROVIDER`                    | The requesting module cannot resolve the token. `details` identifies the lookup. |
| `PROVIDER_CYCLE`                      | The container reaches a provider cycle it cannot resolve lazily.                 |
| `MISSING_REQUEST_CONTEXT`             | A request-scoped resolution has no active context.                               |
| `UNSUPPORTED_PROVIDER_SCOPE`          | A provider declares an unrecognized lifetime.                                    |
| `INVALID_PROVIDER`                    | A provider entry has an unsupported shape.                                       |
| `UNRESOLVED_CONSTRUCTOR_DEPENDENCIES` | The container cannot read a constructor's dependencies.                          |
| `INVALID_MODULE`                      | A module definition is invalid, such as a class missing `@Module()`.             |
| `INVALID_CONTROLLER`                  | A controller or handler declaration is invalid.                                  |
| `UNSUPPORTED_CONTROLLER`              | The platform cannot mount a controller.                                          |
| `DUPLICATE_ROUTE`                     | Two controller declarations claim the same method and path.                      |
| `INVALID_CONFIGURATION`               | The configuration schema or its result is invalid.                               |
| `INVALID_CONFIGURATION_VALUE`         | A valid schema refuses the supplied configuration value.                         |
| `INVALID_VALIDATION_MODEL`            | A route names a class without `@Validation()` metadata.                          |
| `INVALID_NATIVE_APPLICATION`          | Elysia's `configureNative` returns a different instance.                         |
| `UNSUPPORTED_ELYSIA_VERSION`          | The installed Elysia lacks a required native API.                                |
| `APPLICATION_NOT_LISTENING`           | `getUrl()` runs before the application listens.                                  |
| `UNSUPPORTED_ARGUMENT_HOST`           | An execution context lacks the requested argument host.                          |
| `INVALID_WEBSOCKET_GATEWAY`           | A gateway declaration or lifecycle method is invalid.                            |
| `DUPLICATE_WEBSOCKET_GATEWAY`         | Two gateways claim the same path.                                                |
| `DUPLICATE_WEBSOCKET_HANDLER`         | A gateway declares an event more than once.                                      |
| `INVALID_WEBSOCKET_MESSAGE`           | The client message has an invalid `{ event, data }` envelope.                    |
| `UNKNOWN_WEBSOCKET_EVENT`             | The gateway has no subscription for the event.                                   |
| `WEBSOCKET_HANDLER_ERROR`             | A message or lifecycle handler fails.                                            |

Run `bun test packages/core/src` from the repository root to verify graph compilation, provider lookup, and lifetimes. See [@aponiajs/core](../../packages/core/README.md) for the owning package and [Architecture and style](./architecture-and-style.md) for the application layout.
