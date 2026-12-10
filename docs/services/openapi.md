# OpenAPI

Publish an OpenAPI document when consumers need to discover your HTTP routes
and their declared schemas. `@aponiajs/openapi` reads the compiled route plans
and serves a document with validated application metadata. The application
continues to enforce validation on each route.

## What the document is not

OpenAPI describes what the application declares. The route's validation
pipeline decides whether a request reaches its handler and returns `422`
for validation failures. Use the document as input to a separate client
generator if you need a client. The package serves a small HTML index with
the JSON document's address. [Validation](../learn/07-validation.md)

## Registration

Install the package and the Zod dependency used by the sample configuration.

```bash
bun add @aponiajs/openapi zod
```

Register `OpenApiModule.forRoot` alongside the controllers you want to describe.
Save the configuration declaration in the next section as
`src/openapi.config.ts` and the application below as `src/main.ts`.

```ts
import { Controller, Get, Module, Param } from "@aponiajs/common";
import { OpenApiModule } from "@aponiajs/openapi";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { OpenApiConfig } from "./openapi.config.ts";

@Controller("widgets")
class WidgetsController {
  @Get(":id")
  findOne(@Param("id") id: string) {
    return { id };
  }
}

const docs = OpenApiModule.forRoot({ configuration: OpenApiConfig });

@Module({ imports: [docs], controllers: [WidgetsController] })
export class AppModule {}

const application = await AponiaFactory.create(AppModule);
await application.listen(Number(Bun.env.PORT ?? 3000));
```

Start the application with `bun run src/main.ts` and request the document.

```bash
curl http://localhost:3000/openapi/json
```

The response is `200` and includes the `get` operation under
`paths["/widgets/{id}"]`. The HTML index is available at `/openapi`. The `path`
option moves both endpoints together.

## Serving in production

The document is served unless `NODE_ENV` is `"production"`, where it is off
by default: serving the application's API shape in production is an explicit
opt-in, not a default. `enabled: true` serves it in production;
`enabled: false` turns it off anywhere. A disabled registration still
provides and exports the configuration, so the application reads its own
metadata back, but mounts no controller and serves no document. When a test
passes `NODE_ENV` through the registration's `source`, that value is what
the default reads. [Observability defaults](./observability.md)

An import of this dynamic registration causes `aponia build` to decline
ahead-of-time lowering for the importing module. The application lowers the
root from its decorators at startup and serves the document. [Build](../tooling/cli.md#build)

## The validated configuration

Provide a configuration token whose value has an `info` object with a title
and version. The example uses defaults when the title and version variables
are absent. Empty or whitespace-only titles and versions fail validation.

```ts
import { defineConfiguration } from "@aponiajs/common";
import { z } from "zod";

export const OpenApiConfig = defineConfiguration(
  z
    .object({
      OPENAPI_TITLE: z.string().min(1).default("Widgets API"),
      OPENAPI_VERSION: z.string().min(1).default("1.0.0"),
      OPENAPI_DESCRIPTION: z.string().optional(),
    })
    .transform(({ OPENAPI_TITLE, OPENAPI_VERSION, OPENAPI_DESCRIPTION }) => ({
      info: {
        title: OPENAPI_TITLE,
        version: OPENAPI_VERSION,
        description: OPENAPI_DESCRIPTION,
      },
    })),
  "openapi.config",
);
```

OpenAPI requires `title` and `version`. The module checks that both are
non-empty and includes `description` only if supplied. It provides and
exports the validated `OpenApiConfig` token. Override the environment with a
literal `source` in the registration when testing configuration.
[Configuration](../build/configuration.md)

## What the document reflects

| Declaration                                        | In the document                                                                        |
| -------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `@Controller("widgets")` and `@Get(":id")`         | `/widgets/{id}` with a `get` operation                                                 |
| Route without a schema                             | The operation with no request body                                                     |
| `body` with a raw validator or `@Validation` class | `requestBody`                                                                          |
| `query`, `params`, `headers`, `cookie`             | `parameters` with `in` set to `query`, `path`, `header`, or `cookie`                   |
| `response` with one validator                      | A response schema for the `@HttpCode()` status, or `200` by default                    |
| `response` with a map of validators by status      | One entry in `responses` per declared status                                           |
| `@Deprecated()`                                    | `deprecated: true` on the operation, alongside the route's runtime deprecation headers |

The module derives `operationId` from the method and path, such as
`getWidgetsId` for `GET /widgets/{id}`. It inlines schemas into each operation
and leaves `components.schemas` empty. Summaries, tags, security declarations,
servers, and validation model names are outside this projection.

The document covers compiled HTTP route plans. It omits routes added through
registration callbacks, WebSocket gateways, and `ALL`, `OPTIONS`, and `HEAD`.
It also omits routes whose paths start with the document's mount path.

## One document per application

Use one registration per application. `key` identifies the registration and
defaults to `"openapi"`. A repeated key causes `DUPLICATE_MODULE`. Distinct keys
and distinct paths create separate controllers and documents. Reading a
configuration token exported by both registrations raises `AMBIGUOUS_PROVIDER`.

## Errors

| Error                          | When it occurs                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `INVALID_CONFIGURATION_VALUE`  | The schema rejects the value, `info.title` or `info.version` is missing or blank, or `info.description` is supplied as a non-string. |
| `INVALID_CONFIGURATION`        | `provideConfiguration` receives an invalid Standard Schema declaration or an asynchronous validation result.                         |
| `TypeError`                    | The registration path is relative.                                                                                                   |
| `UNSUPPORTED_PLATFORM_FEATURE` | The platform lacks the `http` capability required to serve the document.                                                             |
| `503`                          | The document is requested before the boot publishes the application container.                                                       |

Configuration value failures carry `{ configuration, issues }`. The list
contains every issue the validator reports.

## Links

```bash
bun test packages/openapi
```

- [Package README](../../packages/openapi/README.md)
- [Authoring a plugin package](../tooling/plugin-packages.md)
- [Platform parity](../platforms/platform-parity.md)
- [Configuration](../build/configuration.md)
