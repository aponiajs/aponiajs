# End-to-End Types with Eden Treaty

Give a TypeScript client the same route contract your Elysia server uses.
AponiaJS can return the composed native application with its inferred routes.
Export that application's type and pass it to Eden Treaty to check client calls
against the server's methods, parameters, and schemas.

## Install

Add AponiaJS and the supported version of Elysia to the server package.

```bash
bun add @aponiajs/common @aponiajs/platform-elysia elysia@2.0.0-rc.4
```

Add Eden to the client package. Keep its Elysia version aligned with the
server. See [Elysia compatibility](./elysia-compatibility.md).

```bash
bun add @elysia/eden@2.0.0-rc.1
bun add --dev elysia@2.0.0-rc.4
```

## Define and export the application

Wrap the native routes in `definePlugin` and add the plugin to `defineModule`.
The module descriptor retains the exact plugin type. `createNative` composes
the routes and returns the Elysia instance. Save this example as
`backend/src/server.ts`.

```ts
// backend/src/server.ts
import { defineModule } from "@aponiajs/common";
import { AponiaFactory, definePlugin } from "@aponiajs/platform-elysia";
import { Elysia, t } from "elysia";

const userSchema = t.Object({
  id: t.Number(),
  name: t.String(),
});

const apiRoutes = definePlugin(
  new Elysia({ name: "api-routes" }).get(
    "/users/:id",
    {
      params: t.Object({ id: t.Number() }),
      response: userSchema,
    },
    ({ params }) => ({
      id: params.id,
      name: `user-${params.id}`,
    }),
  ),
  { key: "api-routes" },
);

export const AppModule = defineModule({
  id: "AppModule",
  imports: [apiRoutes],
});

export const app = await AponiaFactory.createNative(AppModule);
export type App = typeof app;

if (import.meta.main) {
  app.listen(3000);
}
```

Run `bun backend/src/server.ts` to start the server. `GET /users/42` returns
`{ "id": 42, "name": "user-42" }`. The returned `app` also supports native methods
such as `use`, `handle`, `compile`, and `stop`.

## Create the client

Import `App` as a type so the client build can read the contract without
loading the server code. In a workspace, configure `@backend/server.ts` to
resolve to the server file or use its relative path. Run this client while the
server is listening. It prints `user-42`.

```ts
// frontend/src/api.ts
import { treaty } from "@elysia/eden";
import type { App } from "@backend/server.ts";

export const api = treaty<App>("http://localhost:3000");

const result = await api.users({ id: 42 }).get();

if (result.error) {
  throw result.error.value;
}

console.log(result.data.name);
```

TypeScript rejects a Boolean path parameter and rejects `POST` because the
plugin declared only `GET` for this path.

```ts
// @ts-expect-error The path parameter accepts a string or number, not a boolean.
void api.users({ id: true }).get();

// @ts-expect-error This route only exposes GET.
void api.users({ id: 42 }).post();
```

## Use Aponia controllers and dependency injection

Use `controller` when a route needs an injected service and you want Elysia to
infer the request types. AponiaJS resolves `UsersService` from the module and
constructs `UsersController`. Return the native chain from the registration
callback so the route also reaches Eden.

```ts
import { defineModule, provideClass } from "@aponiajs/common";
import { AponiaFactory, controller } from "@aponiajs/platform-elysia";
import { t } from "elysia";

class UsersService {
  find(id: number) {
    return { id, name: `user-${id}` };
  }
}

class UsersController {
  constructor(readonly users: UsersService) {}
}

const usersController = controller(UsersController, [UsersService], (app, controller) =>
  app.get(
    "/users/:id",
    {
      params: t.Object({ id: t.Number() }),
      response: t.Object({
        id: t.Number(),
        name: t.String(),
      }),
    },
    ({ params }) => controller.users.find(params.id),
  ),
);

const AppModule = defineModule({
  id: "AppModule",
  providers: [provideClass(UsersService, [])],
  controllers: [usersController],
});

export const app = await AponiaFactory.createNative(AppModule);
export type App = typeof app;
```

Elysia infers `params.id` from the route hook. The dependency tuple also keeps
its types. `typeof app` names the inferred application type for another
TypeScript compilation. An in-process test can call `treaty(app)` directly.

For a descriptor that owns a separate plugin instance, use `defineController`
and return the typed plugin from `buildPlugin`. The following replaces the
`usersController` declaration above.

```ts
import { defineController } from "@aponiajs/platform-elysia";
import { Elysia, t } from "elysia";

const usersController = defineController(UsersController, {
  inject: [UsersService],
  buildPlugin: (controller) =>
    new Elysia({ name: "users-controller" }).get(
      "/users/:id",
      { params: t.Object({ id: t.Number() }) },
      ({ params }) => controller.users.find(params.id),
    ),
});
```

`defineController(..., { registerRoutes })` can also register routes on the
root instance. A callback that returns `void` still mounts its routes at
runtime. Return the fluent chain to include those routes in the inferred type.
Returning a different instance causes `INVALID_CONTROLLER` at bootstrap.

Imports and controllers are composed in bootstrap order. Routes registered by
`configureNative` can also contribute to the type. In this example, Eden sees
`GET /health` in addition to the module's routes.

```ts
const app = await AponiaFactory.createNative(AppModule, {
  configureNative: (native) => native.get("/health", () => ({ status: "ok" as const })),
});
```

## High-DX Route Descriptors with `defineControllerRoutes`

Use `defineControllerRoutes` to declare paths, schemas, and parameter bindings
as data. Eden infers the resulting routes. In this example, `GET /users/:id`
uses a reusable data transfer object (DTO) for its response. `POST /users`
validates its body with another DTO and declares its `200` response inline.
Install `zod` to run the example.

```ts
import { createDto, defineModule, provideClass } from "@aponiajs/common";
import { AponiaFactory, defineControllerRoutes } from "@aponiajs/platform-elysia";
import { t } from "elysia";
import { z } from "zod";

// DTOs require no path — they are pure validation and transport contracts
const UserDto = createDto(
  z.object({
    id: z.number(),
    name: z.string(),
  }),
);

const CreateUserDto = createDto(
  z.object({
    name: z.string().min(2),
  }),
);

class UsersService {
  find(id: number) {
    return { id, name: `user-${id}` };
  }
  create(data: { name: string }) {
    return { id: 42, name: data.name };
  }
}

class UsersController {
  constructor(readonly users: UsersService) {}
  find(id: number) {
    return this.users.find(id);
  }
  create(data: { name: string }) {
    return this.users.create(data);
  }
}

export const usersController = defineControllerRoutes(UsersController, {
  path: "users",
  inject: [UsersService],
  routes: [
    {
      method: "GET",
      path: ":id",
      propertyKey: "find",
      parameters: [{ index: 0, kind: "params", property: "id" }],
      schema: {
        params: t.Object({ id: t.Number() }),
        response: UserDto, // Separate DTO
      },
    },
    {
      method: "POST",
      path: "",
      propertyKey: "create",
      parameters: [{ index: 0, kind: "body", property: undefined }],
      schema: {
        body: CreateUserDto, // Separate DTO
        response: {
          200: t.Object({ id: t.Number(), name: t.String() }), // Inline schema
        },
      },
    },
  ] as const,
});

const AppModule = defineModule({
  id: "AppModule",
  providers: [provideClass(UsersService, [])],
  controllers: [usersController],
});

export const app = await AponiaFactory.createNative(AppModule);
export type App = typeof app;
```

A typed `post({ name: "Ada" })` call to `/users` returns
`{ "id": 42, "name": "Ada" }`. A string shorter than two characters still passes
TypeScript's string check. The server rejects it with `422`.

## Connecting Decorated Controllers with Descriptor Artifacts

Run `aponia build` to emit `descriptors.generated.ts` for decorated controllers
that the compiler can lower. The server can keep booting from the decorated
`AppModule`. The generated descriptor supplies the static contract to the
client.

```ts
// src/main.ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

export async function bootstrap(): Promise<void> {
  const application = await AponiaFactory.create(AppModule);
  await application.listen(Number(Bun.env.PORT ?? 3120));
}

if (import.meta.main) {
  await bootstrap();
}
```

Import the generated root descriptor as a type, project it through
`ElysiaApplication`, and point Treaty at the server. To boot from the same
artifact explicitly, pass the `descriptors` option. See [Build-time generated
module descriptors](../../packages/platform-elysia/README.md#build-time-generated-module-descriptors).

```ts
import { treaty } from "@elysia/eden";
import type { ElysiaApplication } from "@aponiajs/platform-elysia";
import type { AppModuleDescriptor } from "./descriptors.generated.ts";

export type App = ElysiaApplication<typeof AppModuleDescriptor>;
export const api = treaty<App>("http://localhost:3120");
```

## Test without opening a port

Pass a native application directly to `treaty`. The request goes through
Elysia's in-process handler. This test reuses the server from the first example
and asserts the typed `GET` result.

```ts
import { expect, test } from "bun:test";
import { treaty } from "@elysia/eden";
import { app } from "../src/server.ts";

test("reads a user through the typed application", async () => {
  const api = treaty(app);

  const result = await api.users({ id: 42 }).get();

  expect(result.error).toBeNull();
  expect(result.data).toEqual({ id: 42, name: "user-42" });
});
```

## Keep the managed application when needed

Use `AponiaFactory.create` for startup logging, `getUrl`, and managed shutdown.
Pass `application.getNativeApplication()` to Treaty to keep the inferred native
routes while the managed application owns `listen()` and `close()`.

```ts
const application = await AponiaFactory.create(AppModule, {
  logger: false,
});
const api = treaty(application.getNativeApplication());

await application.listen(3000);
await application.close();
```

## Static inference boundary

The client type contains routes that TypeScript can see in source.

- `definePlugin` contributes its native application's routes.
- `defineControllerRoutes` contributes its declared route plans.
- A typed generated module descriptor supplies routes for decorated controllers.
- `controller` and `defineController` direct registrations contribute the fluent
  chain they return. `defineController` can also contribute a typed `buildPlugin` result.
- `defineModule` preserves the exact import and controller tuples as you compose
  them. The tuples do not need `as const` at the call site.
- `configureNative` contributes the native routes in its return type.

Runtime decorator discovery and asynchronous plugin factories can mount routes
beyond those visible to TypeScript. Use a generated descriptor where the build
can lower a decorated controller. This gives the client a type it can read at
compile time.

Run `bun test packages/platform-elysia/src/eden-contract.spec.ts` to verify
Treaty calls. Use `bun run check` for the compile-time assertions.

[Native plugins](./native-plugins.md) ·
[Typed client](../services/client.md) ·
[Testing](../build/testing.md) ·
[Elysia adapter README](../../packages/platform-elysia/README.md) ·
[Runnable Eden Treaty example](../../examples/eden-treaty/README.md)
