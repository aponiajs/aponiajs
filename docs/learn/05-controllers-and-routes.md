# 05 · Controllers and routes

**Use when:** you need to expose a provider over HTTP.

Controllers receive HTTP requests and return responses. A controller groups related routes, and each route selects a handler by HTTP method and path. In this chapter, a controller makes the users service available over HTTP.

Create `src/users/users.controller.ts`. The controller receives the service from [chapter 04](./04-providers-and-injection.md) through its constructor. It reads the ID from the path and delegates the lookup to the service.

```ts
import { Controller, Get, Param } from "@aponiajs/common";
import { UsersService } from "./users.service.ts";

@Controller("users")
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get(":id")
  findUser(@Param("id") id: string) {
    return this.usersService.findOne(id);
  }
}
```

AponiaJS joins the controller prefix `users` with the handler path `:id`. The resulting route matches `GET /users/:id`. Register `UsersController` in `UsersModule` as shown in [chapter 03](./03-modules.md). With `bun run dev` running, send this request.

```bash
curl http://localhost:3000/users/42
```

The server returns `{"id":"42","name":"Ada"}`. The handler name `findUser` is a TypeScript method name. The decorators determine which requests call it.

`@Get()`, `@Post()`, `@Put()`, `@Patch()`, `@Delete()`, `@Head()`, and `@Options()` select specific HTTP methods. `@All()` handles every method on the declared path. A route decorator accepts a path, a [schema](./07-validation.md), or both. For example, `@Post({ body })` mounts at the controller prefix. `@Post("/", { body })` declares the same path explicitly.

Use `@Header(name, value)` to set a response header and `@HttpCode(status)` to set the default status. On Elysia, the handler can override the default with `context.status(...)` or by throwing `HttpError`. A native `Response` keeps its status when it differs from `200`. Elysia applies the configured default to a native `Response` with status `200`.

## Bootstrap

The generated `main.ts` starts the application. It passes the root module to `AponiaFactory.create()` and passes the configured port to `listen()`. A minimal entry point for a project with its own `AppModule` can use the following code.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

async function bootstrap(): Promise<void> {
  const application = await AponiaFactory.create(AppModule);
  await application.listen(Number(Bun.env.PORT ?? 3000));
}

await bootstrap();
```

The entry point handles startup. Controllers handle HTTP, and providers handle application behavior. See the [bootstrap pattern](../build/architecture-and-style.md#bootstrap-pattern).

## Route prefix

To try a prefix, pass the `prefix` option to the factory in `main.ts`. The compiled users lookup then answers at `/api/users/42`. Remove the option after trying it so the later chapters' requests reach `/users/42`.

```ts
const application = await AponiaFactory.create(AppModule, { prefix: "/api" });
```

The factory trims the prefix. An omitted prefix, an empty string, or `/` uses the original paths. A nonstring value or a nonempty prefix without a leading `/` fails with `INVALID_CONFIGURATION_VALUE`. Configured health probes, native plugins, and callback-mounted controllers retain their original paths.

## Versioning

When two versions of a route must coexist, use `@Version()` to give each version its own path. Add `UsersV1Controller` to `UsersModule` to try the example. With the default URI strategy, `GET /v1/users` returns an empty array.

```ts
import { Controller, Get, Version } from "@aponiajs/common";

@Controller("users")
@Version("1")
export class UsersV1Controller {
  @Get()
  findAll() {
    return [];
  }
}
```

A handler-level `@Version("2")` overrides the controller version for that route. A descriptor declares the version in its `RoutePlan.version` field.

Use header negotiation when clients should send a version in a header. With the options below, `GET /users` uses version `1` by default, and `x-api-version` selects a different declared version.

```ts
const app = await AponiaFactory.create(AppModule, {
  versioning: { type: "header", header: "x-api-version", defaultVersion: "1" },
});
```

The strategies are `"uri"`, `"header"`, `"media-type"`, and `"custom"`. Header negotiation defaults to `x-api-version`. Media-type negotiation reads the `version` parameter of `Accept` by default. A custom strategy calls your `extractor`. If negotiation selects an undeclared version of a versioned route, the response is `400` with code `API_VERSION_NOT_FOUND`. The versioned URL `/v1/users` stays available directly. Remove the `versioning` option after trying header negotiation so requests to `/users` in later chapters can reach the unversioned routes you add there.

Give a handler `VERSION_NEUTRAL` to keep its path available without a version prefix. This example keeps `GET /users/health` at the same path even when the controller's other routes are versioned.

```ts
import { Controller, Get, VERSION_NEUTRAL, Version } from "@aponiajs/common";

@Controller("users")
@Version("1")
export class UsersController {
  @Get("health")
  @Version(VERSION_NEUTRAL)
  health() {
    return { status: "pass" };
  }
}
```

## Deprecation

When a route has a replacement, mark the old route with `@Deprecated()`. The response includes `Deprecation: true`. Supply `sunset` for a `Sunset` header and `link` for a `Link` header with `rel="deprecation"`. A handler declaration overrides a controller declaration.

```ts
import { Controller, Deprecated, Get } from "@aponiajs/common";

@Controller("users")
export class UsersController {
  @Get()
  @Deprecated({ sunset: "2027-01-01T00:00:00Z", link: "https://api.example.com/v2/users" })
  findAll() {
    return [];
  }
}
```

## Server-Sent Events

Use Server-Sent Events when clients should receive updates over one HTTP response. `@Sse()` sets the content type to `text/event-stream` and sets `cache-control: no-cache` and `connection: keep-alive` before the handler runs. On Elysia, wrap each event with `sse()`.

```ts
import { Controller, Get, Sse } from "@aponiajs/common";
import { sse } from "@aponiajs/platform-elysia";

@Controller("events")
export class EventsController {
  @Get()
  @Sse()
  async stream() {
    return sse(
      (async function* () {
        yield sse({ event: "tick", data: "1" });
      })(),
    );
  }
}
```

Register `EventsController` in a module and call `GET /events`. The stream emits one `tick` event with `1` as its data. See [platform parity](../platforms/platform-parity.md) for how streaming works on each platform.

## Response serialization

Use `@Serialize()` when the public response should contain only selected fields. The serializer runs after the handler and after the interceptor `interceptAfter` phases. A method serializer takes precedence over a controller serializer.

To try the serializer, temporarily replace the chapter's `UsersController` with this version. The serializer receives the result as `unknown` and checks its shape before reading `id`. A request to `/users/1` returns `{"id":"1","path":"/users/1"}`. If the result has an unexpected shape, the serializer throws and the default error mapping returns `500`. Restore the lookup controller before chapter 06.

```ts
import { Controller, Get, Serialize } from "@aponiajs/common";

@Controller("users")
export class UsersController {
  @Get(":id")
  @Serialize((user, context) => {
    if (typeof user !== "object" || user === null || !("id" in user)) {
      throw new TypeError("The user result must include an ID.");
    }
    return { id: user.id, path: context.path };
  })
  findOne() {
    return { id: "1", name: "Ada", passwordHash: "internal" };
  }
}
```

[Next · 06 · Request parameters](./06-request-parameters.md) · [Architecture and style](../build/architecture-and-style.md)
