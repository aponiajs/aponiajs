# Architecture and Style Guide

Use this guide to place a new feature, decide where its dependencies belong, or find the framework package that owns a change. It covers application layout and both authoring paths. See [Migrating from NestJS](./migrating-from-nest.md) for runtime and tooling differences.

## Design direction

A feature needs a place to own its business behavior and a boundary for sharing it. AponiaJS follows NestJS's application conventions on Bun. A module owns providers and decides what it exports. A service implements business rules. A controller adapts an HTTP request to a service call. The entrypoint in `main.ts` boots the application.

Application code normally uses decorated classes. During boot, the platform lowers their metadata into immutable module, controller, and provider descriptors. You can also write descriptors with `defineModule`, `defineControllerRoutes`, and the `provide*` helpers. Both forms feed the same graph and container. See [Modules](../learn/03-modules.md) and the [descriptor example](../../examples/descriptors/README.md).

Elysia is the default HTTP platform. Hono, H3, Node, and Deno can also boot the graph. Nitro delivers requests to a booted application. See [HTTP platforms and delivery adapters](../platforms/adapters.md).

## Invariants for reviewers and agents

Use these contracts to review a framework change. A change to a contract requires corresponding evidence for its callers.

| Invariant                            | What to review                                                                                                                             | Evidence                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| Both authoring paths work            | Decorators record metadata. Hand-written and generated descriptors can enter the graph directly.                                           | Tests exercise both paths.                              |
| Dependencies point inward            | Each platform depends on `core` and `common`. `core` consumes shared contracts. `common` stays free of HTTP runtime and Bun-specific APIs. | Package manifests, import guards, and type checks.      |
| Descriptors are immutable            | Public definitions, metadata, and inspection results are frozen.                                                                           | Contract tests assert `Object.isFrozen` where required. |
| Failures are structured              | Framework failures use `AponiaError`. HTTP application failures can use RFC 9457 Problem Details.                                          | Tests assert codes, details, or HTTP responses.         |
| Route plans are compiled at boot     | Invokers and gateway plans avoid per-request reflection.                                                                                   | Route and gateway tests.                                |
| Platforms depend on shared contracts | Keep platform-specific behavior inside its package or at a documented native boundary.                                                     | Import boundaries and platform tests.                   |
| Documentation ships with behavior    | Update the owning page, package README, and `llms.txt` when changing a public contract.                                                    | Documentation guards and review.                        |

## Where to change what

Find the owner before adding a file or extending a public contract. Read its `AGENTS.md` with the repository's `RULES.md`.

| Change                                                | Start in                                                                                                                                      |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Decorators or metadata keys                           | `packages/common/src/decorators` and the owning metadata domain. Check the descriptor compiler.                                               |
| Graph, visibility, scopes, or instance caching        | `packages/core/src/scanner` and `packages/core/src/injector`.                                                                                 |
| Route lowering, parameter binding, or route hooks     | `packages/common/src/routing` and the platform's routing code.                                                                                |
| Elysia native plugins and plugin context types        | `packages/platform-elysia/src/plugins` and `packages/platform-elysia/src/interfaces`.                                                         |
| WebSocket declarations and dispatch                   | `packages/common/src/websockets` and the platform's gateway binding.                                                                          |
| Shared route execution, validation, or host contracts | `packages/common/src/kernel` and `packages/common/src/host`.                                                                                  |
| Generator output or CLI parsing                       | `packages/cli/src/generation`, `packages/cli/src/commands`, `packages/cli/templates`, and the collection under `packages/schematics/src/lib`. |
| Published API                                         | The package's `src/index.ts`, README, `llms.txt`, and owning documentation page.                                                              |
| Release or documentation policy                       | `RULES.md`, `docs/AGENTS.md`, and the matching guard specification.                                                                           |

## Application structure

Choose the layout by the kind of code you are placing. A standard application starts with a flat `src/`. Feature code then lives in its own directory. A workspace contains one or more projects with separate roots.

### New standard application

`aponia new` places the root module, controller, and service directly under `src/`. The following layout also shows the default entrypoint, configuration declaration, and test locations.

```text
src/
|-- app.controller.spec.ts
|-- app.controller.ts
|-- app.module.ts
|-- app.service.ts
|-- config.ts
`-- main.ts
test/
`-- app.e2e-spec.ts
```

Add new feature directories beside these starter files. Keep bootstrap in `main.ts`. See [CLI reference](../tooling/cli.md) for the available starter modes.

### Generated feature or resource

With the default source root, a generated REST CRUD resource such as `greeting` keeps its validation models, entity, and tests together under `src/greeting/`. Other transports can generate separate data transfer objects (DTOs) or input types.

```text
src/
|-- app.module.ts
|-- main.ts
`-- greeting/
    |-- entities/
    |   `-- greeting.entity.ts
    |-- greeting.controller.spec.ts
    |-- greeting.controller.ts
    |-- greeting.model.ts
    |-- greeting.module.ts
    |-- greeting.service.spec.ts
    `-- greeting.service.ts
```

Add top-level `common/`, `config/`, or `database/` directories when several features use that code. For example, put a guard shared by multiple features in `src/common/guards/`. A team can choose a base directory such as `src/modules/` through its generator configuration. The default base directory is the project's source root.

### Framework workspace

The AponiaJS framework repository uses `packages/*` for publishable workspaces and `examples/*` for executable applications. Generated application workspaces use `apps/<name>` for applications and `libs/<name>` for libraries. `aponia new` starts in standard mode. Adding an application with `aponia g app <name>` converts the standard layout. See the [CLI workspace migration steps](./migrating-from-nest.md#cli).

### Framework package source

Group implementation files under the domain that owns them, such as `scanner/` for the module graph, `injector/` for provider resolution, or `routing/` for route plans. The only public barrel is `src/index.ts`. For example, a package with a service, module, and contract can use this layout.

```text
packages/<package>/src/
|-- <domain>/
|   |-- interfaces/
|   |   `-- <name>.interface.ts
|   `-- <name>.service.ts
|-- <name>.module.ts
`-- index.ts
```

Place each type-only contract in `interfaces/<original-basename>.interface.ts` alongside its owning domain. Keep an existing `*.types.ts` file when the mirrored Nest package uses that form. Reserve `*.constants.ts` for values shared by implementation and type modules. Keep one Nest kind per implementation file. A general-purpose implementation such as `graph-compiler.ts` keeps its descriptive name.

AponiaJS builds packages from `src/`. The surveyed Nest libraries build from `lib/`. See [Documented deviations](./migrating-from-nest.md#documented-deviations) for the source layout correspondence. Each package's `AGENTS.md` lists the exact domains it owns. The [package catalog](../reference/packages.md) describes their public responsibilities.

Bun discovers unit tests at `src/**/*.spec.ts`. Vite+ discovers public conformance tests at `test/*.conformance.ts`. Tests with a live dependency belong in `test/*.e2e-spec.ts`. `scripts/source-layout.spec.ts` checks the source layout and kind suffixes.

## File responsibilities

Name the file after the kind it exports. This lets a reader locate route ownership, business behavior, or runtime wiring from the file tree.

| File suffix       | Responsibility                                                         |
| ----------------- | ---------------------------------------------------------------------- |
| `.module.ts`      | Declare imports, providers, controllers, exports, and module identity. |
| `.service.ts`     | Implement business behavior shared by callers.                         |
| `.controller.ts`  | Own HTTP routes and delegate to services.                              |
| `.gateway.ts`     | Own WebSocket messages and delegate to services.                       |
| `.guard.ts`       | Implement `CanActivate`.                                               |
| `.interceptor.ts` | Implement an `Interceptor`.                                            |
| `.pipe.ts`        | Implement `PipeTransform`.                                             |
| `.filter.ts`      | Declare an exception filter with `@Catch()`.                           |
| `.middleware.ts`  | Implement `AponiaMiddleware`.                                          |
| `.strategy.ts`    | Implement a strategy class.                                            |
| `.decorator.ts`   | Export a decorator factory.                                            |
| `.dto.ts`         | Define a non-REST input contract.                                      |
| `.entity.ts`      | Define a persistence entity.                                           |
| `.repository.ts`  | Implement persistence operations for an entity.                        |
| `.provider.ts`    | Export a provider with no more specific kind.                          |
| `.providers.ts`   | Group provider factory helpers.                                        |
| `.accessor.ts`    | Read metadata or configuration.                                        |
| `.explorer.ts`    | Discover declarations.                                                 |
| `.model.ts`       | Declare validation model classes and derive their types.               |
| `.interface.ts`   | Declare type-only contracts under `interfaces/`.                       |
| `.constants.ts`   | Declare runtime values shared by implementation and type modules.      |
| `.spec.ts`        | Test behavior beside the owning source.                                |
| `.conformance.ts` | Test the public contract with Vite+ under `test/`.                     |
| `.e2e-spec.ts`    | Test the running application or a live dependency under `test/`.       |
| `main.ts`         | Create the application, start the platform, and own process startup.   |

## Naming

Use PascalCase for classes and types, camelCase for functions and variables, and uppercase for exported token constants such as `APP_NAME`. Name a module for the feature it owns, such as `GreetingModule`. Name tests for observable behavior, such as `resolves exported providers`.

## Dependency rules

- Import a module when the consuming module needs an export. Export only the providers downstream modules need.
- Pass dependencies to services through constructors. Business logic should work through those dependencies and leave container lookup at the application boundary.
- Import another package through its public package name. Keep runtime-specific APIs such as Elysia and Bun in their owning packages.
- Keep constructors synchronous. Use an async singleton factory when a dependency must be ready before consumers are constructed. Use [lifecycle hooks](./lifecycle.md) for application startup or shutdown work.

## Module, controller, gateway, and service flow

`main.ts` passes `AppModule` to `AponiaFactory.create`. The root imports feature modules, and each feature registers its controllers, gateway providers, and services. Controllers and gateways own their transport entrypoints. A service owns behavior that both entrypoints can call.

Use a [standalone application context](./lifecycle.md#standalone-application-context) when a worker or command needs to resolve a service and invoke it without an HTTP listener.

## Module and service pattern

Give a feature service the reusable operation, then register it with its feature module. In the greeting feature, put `GreetingService` in `greeting.service.ts`.

```ts
import { Injectable } from "@aponiajs/common";

@Injectable()
export class GreetingService {
  createGreeting(): string {
    return "Hello, AponiaJS!";
  }
}
```

After adding the [controller](#controller-pattern), wire both classes together in `greeting.module.ts`.

```ts
import { Module } from "@aponiajs/common";
import { GreetingController } from "./greeting.controller.ts";
import { GreetingService } from "./greeting.service.ts";

@Module({
  controllers: [GreetingController],
  providers: [GreetingService],
})
export class GreetingModule {}
```

Import `GreetingModule` into `AppModule` to mount its routes. The service is available to the feature's controller. Export it only if other modules will inject it. See [Dependency injection](./dependency-injection.md#visibility).

## Controller pattern

Use a controller to define where a request goes. This example maps `GET /greetings` to `GreetingService.createGreeting()`. Save it as `greeting.controller.ts` next to the service.

```ts
import { Controller, Get } from "@aponiajs/common";
import { GreetingService } from "./greeting.service.ts";

@Controller("greetings")
export class GreetingController {
  constructor(private readonly greetingService: GreetingService) {}

  @Get()
  getGreeting(): string {
    return this.greetingService.createGreeting();
  }
}
```

The platform mounts the route and the container injects the service. The request returns `Hello, AponiaJS!`. A missing `GreetingService` registration fails boot with `MISSING_PROVIDER`.

## WebSocket gateway pattern

A gateway handles messages for a socket path. Register `GreetingGateway` in the feature module's `providers` alongside `GreetingService`.

```ts
import { MessageBody, SubscribeMessage, WebSocketGateway } from "@aponiajs/common";
import { GreetingService } from "./greeting.service.ts";

@WebSocketGateway("/greetings")
export class GreetingGateway {
  constructor(private readonly greetingService: GreetingService) {}

  @SubscribeMessage("greetings.create")
  create(@MessageBody("name") name: string): string {
    return `${name}: ${this.greetingService.createGreeting()}`;
  }
}
```

A `greetings.create` message with `{ "name": "Ada" }` as its data returns `Ada: Hello, AponiaJS!`. The gateway handles the socket and the service supplies the greeting. See [WebSocket gateways](../platforms/websockets.md) for the JSON envelope and platform socket types.

## Route validation pattern

Attach a schema to a route when external data needs validation before it reaches your service. A `@Validation()` model wraps one complete validator. Give create, update, and path parameters their own models. A `PATCH` route can then declare `{ params: UserParams, body: UpdateUser }`, while a `DELETE` route can use `{ params: UserParams }`.

For example, a create route declares `@Post("/", { body: CreateUser })` and reads `@Body() body: CreateUser`. A same-named interface extending `InferValidatorOutput<typeof createUserSchema>` supplies the output type for the model class. The validator may implement [Standard Schema](https://standardschema.dev), as Zod, ArkType, and Valibot do, or use a supported TypeBox schema. A schema slot may also take the raw validator.

The slots are `body`, `query`, `params`, `headers`, `cookie`, and `response`. A request that fails route schema validation receives `422` before the handler runs. See [Validation](../learn/07-validation.md) for the complete model and controller example and status-specific response schemas.

### Request parameters

Use parameter decorators to name the parts of a request your handler needs. For a route such as `@Get(":id")`, `@Param("id") id: string` binds one path parameter. The method's own annotation supplies the TypeScript type. `@Body()`, `@Query()`, `@Param()`, `@Headers()`, `@Cookie()`, and `@State()` accept an optional property name. `@Req()` gives the native `Request`. `@ResponseSettings()` gives the mutable response settings. `@HttpStatus()` gives the status helper. `@Context()` gives the full platform context. See [Request parameters](../learn/06-request-parameters.md).

A handler with no parameter decorators can declare one context parameter. Use `RouteContext<typeof schema>` from `@aponiajs/common` for the shared contract. Use Elysia's `HandlerContext<typeof schema>` from `@aponiajs/platform-elysia` for native fields such as `status`, `set`, `cookie`, `store`, and `redirect`. Both accept schemas with validation models, including response maps.

If an Elysia plugin adds context fields, name its type explicitly. Use `HandlerContext<typeof clock>` for one plugin, `HandlerContext<[typeof clock, typeof jwt]>` for several, and `HandlerContext<typeof schema, typeof clock>` when the route also declares a schema. An application can share an alias such as `AppContext<TSchema extends RouteInputSchema = {}> = HandlerContext<TSchema, AppPlugins>`. `definePlugin` lets the module import carry the plugin type. With a same-named value and type export, `HandlerContext<clock>` can use that type directly. The merge covers the decorators, state, and global or scoped derives visible to routes mounted beside the plugin. See [Native Elysia plugins](../platforms/native-plugins.md) for typing and mounting examples.

## Bootstrap pattern

Keep application creation and listening in `main.ts`. The following entrypoint boots `AppModule` and listens on port `3000`.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

async function bootstrap(): Promise<void> {
  const application = await AponiaFactory.create(AppModule);
  await application.listen(3000);
}

await bootstrap();
```

Use `AponiaFactory.createNative(AppModule)` when callers need the composed Elysia instance. Static `defineModule` imports preserve typed controller and native plugin routes for Eden Treaty. Decorated routes still mount at runtime. See [Eden Treaty](../platforms/eden-treaty.md) for the supported type path.

### Elysia compilation policy

A decorated route becomes an immutable plan at bootstrap. The platform builds a fixed-arity invoker and registers it on the root Elysia application. The invoker binds each parameter to its context field.

When first-request latency matters, set the native compilation policy at creation.

```ts
const application = await AponiaFactory.create(AppModule, {
  elysia: { precompile: true },
});
await application.listen(3000);
```

`precompile: true` asks Elysia to compile route handlers when the application starts listening. The default composes them on first use. JavaScriptCore owns machine-code generation, and `aponia build` owns Aponia's build-time artifacts.

A build tool can emit route plans through `defineControllerRoutes`. A controller can also own native routes with `defineController(..., { registerRoutes })` or the concise `controller(...)` facade for Elysia inference. `buildPlugin` is the compatibility path for an isolated Elysia plugin. Callbacks and plugins own their hooks. Framework enhancers and the default Problem Details mapping apply to compiled route plans. An unhandled callback-route failure follows Elysia's native `500` behavior, which can include the exception message. See [Execution enhancers](./enhancers.md).

Run `bun run example:basic` from the repository root to follow the module, controller, service, and bootstrap pattern in a running application. See the [basic example](../../examples/basic/README.md) for its routes and the [Elysia package](../../packages/platform-elysia/README.md) for the factory API.
