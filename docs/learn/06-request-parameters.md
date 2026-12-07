# 06 · Request parameters

**Use when:** a handler needs one value from the request instead of the whole context.

A handler may need a path parameter, a header, or a field from the body. Parameter decorators bind those parts of the request directly to the method's arguments.

Choose the decorator according to where the client sends the value. For bodies, queries, path parameters, headers, cookies, and state, pass a property name to read one value. Call the decorator without a name to receive the whole field.

| Decorator              | Value passed to the handler                            |
| ---------------------- | ------------------------------------------------------ |
| `@Body()`              | Parsed body, validated when the route defines a schema |
| `@Query("term")`       | The parsed value of the `term` query parameter         |
| `@Param("id")`         | The `id` part of a matched route path                  |
| `@Headers("x-agent")`  | The value of the `x-agent` request header              |
| `@Cookie("session")`   | The value of the `session` cookie                      |
| `@Ip()`                | The peer address or `undefined` if unavailable         |
| `@HostParam()`         | The request host                                       |
| `@HostParam("tenant")` | The first label of the host                            |
| `@State()`             | The application store                                  |
| `@Req()`               | The native `Request`                                   |
| `@ResponseSettings()`  | Mutable response settings                              |
| `@HttpStatus()`        | The typed helper for returning a status and body       |
| `@Context()`           | The whole platform request context                     |

To add an optional query parameter to the [users route](./05-controllers-and-routes.md), import `Query` from `@aponiajs/common` and replace `findUser` with this method. The path still supplies the ID. The query supplies `expand` when present.

```ts
@Get(":id")
findUser(@Param("id") id: string, @Query("expand") expand: string | undefined) {
  return { ...this.usersService.findOne(id), expand };
}
```

Send a request with `expand` to see the value included in the response.

```bash
curl 'http://localhost:3000/users/42?expand=profile'
```

The response is `{"id":"42","name":"Ada","expand":"profile"}`. With no `expand` query parameter, the argument is `undefined`. TypeScript annotations describe the values that reach the handler. Declare a [route schema](./07-validation.md) to enforce requirements at runtime.

## Whole context

Use `@Context()` when the handler needs several request and response fields together. A handler with zero parameter decorators can also accept the context as its single argument. In either form, give the parameter a TypeScript annotation for the fields you use.

| Annotation                      | Import from                 | Use for                         |
| ------------------------------- | --------------------------- | ------------------------------- |
| `RouteContext<typeof schema>`   | `@aponiajs/common`          | Platform-neutral context        |
| `HandlerContext<typeof schema>` | `@aponiajs/platform-elysia` | Elysia context and schema types |
| `ElysiaResponseSettings`        | `@aponiajs/platform-elysia` | Response settings               |
| `ResponseStatus<typeof schema>` | `@aponiajs/platform-elysia` | The typed status helper         |

This Elysia example reads a name from the body and sets a response header on the success path. It returns `403` when the requested name is `root`.

```ts
import { Context, Controller, Post } from "@aponiajs/common";
import { type HandlerContext } from "@aponiajs/platform-elysia";
import { t } from "elysia";

const previewSchema = { body: t.Object({ name: t.String() }) };

@Controller("users")
export class UsersPreviewController {
  @Post("preview", previewSchema)
  preview(@Context() context: HandlerContext<typeof previewSchema>) {
    if (context.body.name === "root") {
      return context.status(403, "forbidden");
    }
    context.set.headers["x-preview"] = "1";
    return { name: context.body.name };
  }
}
```

To try this example, save it as `src/users/users-preview.controller.ts` and register `UsersPreviewController` alongside `UsersController`. Send `POST /users/preview` with `{"name":"Ada"}` as a JSON body. The response includes `x-preview: 1` and returns the name. For the complete binding rules, see [request parameters](../build/architecture-and-style.md#request-parameters).

[Next · 07 · Validation](./07-validation.md)
