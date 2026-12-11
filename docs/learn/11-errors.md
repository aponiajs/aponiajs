# 11 · Errors

**Use when:** a route must answer with a deliberate HTTP error, or you need to control what an unexpected failure returns.

A route can return a deliberate HTTP error when it cannot fulfill a request. This chapter starts with a `404` for a missing user, then covers unexpected exceptions and errors raised while the application starts.

## HTTP errors

A route can accept valid input and still fail. For example, a user ID can have the right shape while the corresponding record is absent. On Elysia, `httpErrors.notFound()` creates an `HttpError` that the platform renders as an RFC 9457 Problem Details response. Use a stable application code when clients need to distinguish this case from other `404` responses.

Register this controller in your module and request `/users/42` on your running application. If you built the users route in [chapter 05](./05-controllers-and-routes.md), temporarily replace that controller with this version. The example keeps a single record in memory so the branch for a missing user is easy to exercise.

```ts
import { Controller, Get, Param } from "@aponiajs/common";
import { httpErrors } from "@aponiajs/platform-elysia";

const users = new Map([["1", { id: "1", name: "Ada" }]]);

@Controller("users")
export class UsersController {
  @Get(":id")
  findOne(@Param("id") id: string) {
    const user = users.get(id);
    if (!user) {
      throw httpErrors.notFound(`User ${id} does not exist.`, {
        code: "USER_NOT_FOUND",
      });
    }
    return user;
  }
}
```

The response has status `404`, media type `application/problem+json`, and this body.

```json
{
  "type": "about:blank",
  "title": "Not Found",
  "status": 404,
  "detail": "User 42 does not exist.",
  "code": "USER_NOT_FOUND"
}
```

`httpErrors` covers every 4xx and 5xx status Elysia supports. Common factories include `badRequest()`, `unauthorized()`, `forbidden()`, `notFound()`, `conflict()`, `unprocessableContent()`, `tooManyRequests()`, `internalServerError()`, `badGateway()`, and `serviceUnavailable()`.

Use `httpError()` when the status is numeric or you want to supply Problem Details fields and headers. This function turns a profile validation failure from application code into a response with an extra `field` member.

```ts
import { httpError } from "@aponiajs/platform-elysia";

export function rejectProfile(validationFailure: unknown): never {
  throw httpError(422, "The submitted profile is invalid.", {
    code: "PROFILE_INVALID",
    type: "https://example.com/problems/profile-invalid",
    instance: "/requests/42",
    headers: { "retry-after": "30" },
    extensions: { field: "email" },
    cause: validationFailure,
  });
}
```

`cause` stays on the server-side error. Standard Problem Details members take precedence over `extensions`. A schema rejection before the handler keeps Elysia's native `422` response.

## Unhandled errors

An unexpected exception can carry details meant only for the server. On a compiled route, AponiaJS calls matching exception filters from most specific to least specific and stops when one supplies a response. If a filter throws, the framework reports it and continues. The default mapping runs last. When it handles an unexpected exception, it logs the thrown value under `ExceptionsHandler` and returns `500 application/problem+json` with `code: "INTERNAL_SERVER_ERROR"`. The response omits the original exception, stack, and cause.

The default mapping preserves errors and responses Elysia handles directly. These include validation `422`, parse `400`, codec decode failures, responses from `status()`, and `HttpError` responses from `toResponse()`. Routes registered in a [native controller callback](./13-native-plugins.md#typing-the-additions) use the error hooks declared by that callback.

## Framework errors

If bootstrap rejects with `AponiaError`, use its `code` to identify what to fix. The codes form a closed union, and the error's frozen `details` record carries information such as the missing token. Test the code and any details your application depends on.

This module declares a service that needs a database token the module never provides. Run the file with Bun to see the diagnostic details before any listener can open.

```ts
import { AponiaError, Inject, Injectable, Module, createToken } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";

const DATABASE = createToken<object>("database");

@Injectable()
class UsersService {
  constructor(@Inject(DATABASE) readonly database: object) {}
}

@Module({ providers: [UsersService] })
class BrokenModule {}

try {
  await AponiaFactory.create(BrokenModule, { logger: false });
} catch (error) {
  if (!(error instanceof AponiaError) || error.code !== "MISSING_PROVIDER") {
    throw error;
  }
  console.log(error.details);
}
```

The output identifies `BrokenModule` in `details.module` and `database` in `details.token`.

The table below is a partial selection of the closed union, not the complete list.

| Code                                  | Raised when                                                |
| ------------------------------------- | ---------------------------------------------------------- |
| `MODULE_CYCLE`                        | Module imports form a cycle.                               |
| `DUPLICATE_MODULE`                    | Two modules share one identity.                            |
| `DUPLICATE_PROVIDER`                  | One module declares a token twice.                         |
| `INVALID_EXPORT`                      | A module exports a token it cannot resolve.                |
| `AMBIGUOUS_PROVIDER`                  | Two imports resolve the token to different modules.        |
| `MISSING_PROVIDER`                    | A dependency has no visible provider.                      |
| `PROVIDER_CYCLE`                      | Providers depend on each other in a cycle.                 |
| `UNRESOLVED_CONSTRUCTOR_DEPENDENCIES` | Constructor parameter types cannot be read.                |
| `INVALID_MODULE`                      | A class is used as a module without `@Module()`.           |
| `INVALID_CONTROLLER`                  | A controller cannot be mounted.                            |
| `DUPLICATE_ROUTE`                     | Two routes claim the same method and path.                 |
| `INVALID_CONFIGURATION_VALUE`         | A configuration value fails its schema.                    |
| `INVALID_VALIDATION_MODEL`            | A route uses a class without `@Validation()`.              |
| `APPLICATION_NOT_LISTENING`           | The caller asks for `getUrl()` before the listener starts. |
| `INVALID_WEBSOCKET_GATEWAY`           | A gateway declaration is invalid.                          |
| `UNKNOWN_WEBSOCKET_EVENT`             | A client sends an event the gateway has no handler for.    |

Import cycles and missing dependencies can fail graph compilation. Provider cycles can fail during instance resolution. After startup, a gateway reports unknown events to the client in a WebSocket `exception` message.

Run `bun test ./packages/platform-elysia/src/routing/http-error.spec.ts` from the repository root to verify the Problem Details contract. For more on handling errors, see [execution enhancers](../build/enhancers.md), [WebSocket gateways](../platforms/websockets.md), and the [Elysia adapter README](../../packages/platform-elysia/README.md).

**Previous** [10 · Lifecycle](./10-lifecycle.md) · **Next** [12 · Logging](./12-logging.md)
