# 07 · Validation

**Use when:** a route accepts client input that must be checked before your code runs.

An HTTP route needs to check the data a client sends before passing it to application code. A route schema declares the values the handler accepts. The platform validates the request before invoking the handler and can also validate the response.

Suppose `POST /users` accepts a name of at least two characters. Use one validator per validation model. The `@Validation()` decorator associates the class with the runtime validator. A TypeScript interface with the same name gives the class the validator's output type.

The example uses Zod, which comes with the generated starter. Save the example in `src/users/users-create.controller.ts` and register `UsersCreateController` in `UsersModule` alongside the existing users controller. Both controllers can use the `users` prefix because their method and path pairs are distinct.

```ts
import { Body, Controller, Post, Validation, type InferValidatorOutput } from "@aponiajs/common";
import { z } from "zod";

const createUserSchema = z.object({ name: z.string().min(2) });

@Validation(createUserSchema)
export class CreateUser {}

export interface CreateUser extends InferValidatorOutput<typeof createUserSchema> {}

@Controller("users")
export class UsersCreateController {
  @Post("/", { body: CreateUser })
  create(@Body() body: CreateUser) {
    return body;
  }
}
```

The `body` slot applies `createUserSchema` to the request. `@Body()` then passes the validated value to `create()`. The example echoes the validated data so you can check the contract.

```bash
curl -i http://localhost:3000/users \
  -H 'Content-Type: application/json' \
  -d '{"name":"Ada"}'

curl -i http://localhost:3000/users \
  -H 'Content-Type: application/json' \
  -d '{"name":"A"}'
```

The first request returns `{"name":"Ada"}`. The second returns `422` on Elysia because the name is too short. The Zod schema produces a plain object, and `@Body()` passes that object to the handler.

## Slots

A slot identifies which part of the request or response a validator checks. Each slot accepts a model class or a raw validator. On Elysia, raw validators include Standard Schema validators and native TypeBox schemas.

| Slot       | Validates        |
| ---------- | ---------------- |
| `body`     | Request body     |
| `query`    | Query parameters |
| `params`   | Path parameters  |
| `headers`  | Request headers  |
| `cookie`   | Cookies          |
| `response` | Response body    |

The `response` slot can hold one validator or a map keyed by status. This standalone example declares separate body shapes for `200` and `404`. The handler returns the `404` shape with `context.status()`.

```ts
import { Controller, Get } from "@aponiajs/common";
import { type HandlerContext } from "@aponiajs/platform-elysia";
import { t } from "elysia";

const findUser = {
  response: {
    200: t.Object({ id: t.Number() }),
    404: t.Object({ code: t.Literal("USER_NOT_FOUND") }),
  },
};

@Controller("users")
class UserController {
  @Get(":id", findUser)
  find(context: HandlerContext<typeof findUser>) {
    return context.status(404, { code: "USER_NOT_FOUND" });
  }
}
```

## Deriving schemas

An update often accepts the create fields and makes each field optional. `partialSchema` delegates that change to the validator's combinator. Likewise, `pickSchema`, `omitSchema`, and `intersectSchema` let the validator perform the requested operation. Keep separate validation model classes for create and update routes.

```ts
import { partialSchema } from "@aponiajs/common";
import { z } from "zod";

const CreateUser = z.object({ email: z.email(), name: z.string() });
const UpdateUser = partialSchema(CreateUser);
```

These helpers require a Standard Schema validator. If the validator lacks the requested operation, the helper throws `AponiaError` with code `INVALID_VALIDATION_MODEL`. The helpers derive validators at runtime and retain the original TypeScript schema type. To infer the updated model's optional fields, use the library's typed combinator directly, such as Zod's `CreateUser.partial()`.

## Types

Write a type annotation for each handler parameter. For example, `body: CreateUser` declares the type at the method parameter, while `{ body: CreateUser }` declares the validator at the route. In Elysia, `HandlerContext<typeof schema>` and `ResponseStatus<typeof schema>` derive input and status-specific response types from the same model-backed schema.

See the [route validation pattern](../build/architecture-and-style.md#route-validation-pattern) and the [validation response differences across platforms](../platforms/platform-parity.md#deliberate-differences).

[Next · 08 · Enhancers](./08-enhancers.md)
