# @aponiajs/common

[![npm](https://img.shields.io/npm/v/%40aponiajs%2Fcommon)](https://www.npmjs.com/package/@aponiajs/common)

Platform-neutral decorators and public contracts for Aponia modules,
controllers, routes, and dependency injection.

## Install

```bash
bun add @aponiajs/common@alpha
```

## Public surface

The public application authoring API includes `@Module()`, `@Controller()`,
HTTP method decorators, WebSocket gateway decorators, `@Injectable()`,
`@Inject()`, `defineConfiguration()` — which returns a `ConfigurationToken`
carrying the schema its value must satisfy — and the guard, interceptor, and
filter decorators. The public types
include the five provider lifecycle contracts — `OnModuleInit`,
`OnApplicationBootstrap`, `BeforeApplicationShutdown`, `OnModuleDestroy`, and
`OnApplicationShutdown` — which a provider implements by declaring the method;
the platform reads that method from the instance, never the type, so
`implements` is optional ([lifecycle guide](../../docs/build/lifecycle.md)). This package does
not depend on Elysia, Bun runtime APIs, or another Aponia package.

```ts
import { Controller, Get, Injectable, Module } from "@aponiajs/common";

@Injectable()
class GreetingService {
  greet(): string {
    return "Hello!";
  }
}

@Controller("greetings")
class GreetingController {
  constructor(private readonly greetings: GreetingService) {}

  @Get()
  getGreeting(): string {
    return this.greetings.greet();
  }
}

@Module({
  controllers: [GreetingController],
  providers: [GreetingService],
})
export class GreetingModule {}
```

For descriptor-first applications, `defineModule()` supplies frozen empty
collections for omitted options and preserves each declared collection as an
exact tuple. Multiple native plugins and controller descriptors therefore keep
their individual route contracts without requiring `as const`.

A plugin declares the peers it needs in `PluginMetadata.peerDependencies`, and
the boot refuses a plugin the running framework cannot satisfy with
`INVALID_CONFIGURATION`, naming the plugin, the peer, the required range, and
the actual version. Ranges follow the `semver` package's grammar (`^`, `~`,
`>=`, exact, `*`), and only `@aponiajs/*` peers resolve at boot, to the running
framework version. See the [native plugins guide](../../docs/platforms/native-plugins.md#plugin-manifests).

Constructor dependencies follow the constructor that actually runs. A subclass
that declares no constructor of its own resolves the parent's reflected
parameter types and `@Inject()` tokens; one that declares its own constructor
reads its own metadata. The
[dependency injection guide](../../docs/build/dependency-injection.md) covers token
and visibility rules in full.

## Route validation

Every HTTP method decorator accepts either a validation-model class or a raw
schema declared with [Standard Schema](https://standardschema.dev), so Zod,
ArkType, Valibot, and platform-native TypeBox validators all work. Validation
runs before the handler, so a rejected request never reaches controller code.

```ts
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Validation,
  type InferValidatorOutput,
} from "@aponiajs/common";
import { z } from "zod";

const createUserSchema = z.object({
  name: z.string().min(2),
});

@Validation(createUserSchema)
class CreateUser {}
interface CreateUser extends InferValidatorOutput<typeof createUserSchema> {}

@Controller("users")
class UserController {
  @Post("/", { body: CreateUser })
  createUser(@Body() body: CreateUser): CreateUser {
    return body;
  }

  @Get(":id")
  findUser(@Param("id") id: string): { id: string } {
    return { id };
  }
}
```

`@Validation()` associates exactly one existing route validator with a class.
Use distinct classes for create, update, parameter, and response contracts.
Because decorators do not change a class's TypeScript instance shape, the
example explicitly merges the schema output into the class interface. Passing a
raw validator directly, such as `{ body: createUserSchema }`, remains supported
as the low-level authoring path.

`body`, `query`, `params`, `headers`, `cookie`, and `response` are the available
schema slots. `response` accepts either one validator for the default success
response or a status map such as `{ 200: User, 404: NotFound }`; each entry may
also be a validation-model class.

## Request parameters

Parameter decorators inject one piece of the request, and an optional name
selects a single property:

| Decorator                | Injects                                         |
| ------------------------ | ----------------------------------------------- |
| `@Body()` / `@Body("k")` | The validated request body                      |
| `@Query()`               | The parsed query string                         |
| `@Param("id")`           | Path parameters                                 |
| `@Headers("x-agent")`    | Request headers                                 |
| `@Cookie("session")`     | Request cookies, or one cookie's value          |
| `@Ip()`                  | The peer address, when the platform knows it    |
| `@HostParam()`           | The request host, or its first label when named |
| `@State()`               | Application state                               |
| `@Req()`                 | The native `Request`                            |
| `@ResponseSettings()`    | The mutable response settings                   |
| `@HttpStatus()`          | The response status helper                      |
| `@Context()`             | The whole platform context                      |

A handler with no parameter decorators may declare one unannotated parameter to
receive the context, typed platform-neutrally by
`RouteContext<typeof schema>`. An Elysia application can annotate it with
`HandlerContext<typeof schema>` from `@aponiajs/platform-elysia` to keep
Elysia's own context types.

`@ResponseSettings()` exposes the mutable response settings — a status and
headers. Redirects are not a response setting: return the platform's inline
`redirect(url)` helper from the handler, because an assigned redirect on the
response settings is ignored by the platform.

## Execution enhancers

`@UseGuards()`, `@UseInterceptors()`, and `@UseFilters()` declare the classes
that decide whether a route runs, wrap its result, and answer what it throws.
`@Catch()` names the error types a filter answers:

```ts
import {
  Catch,
  Controller,
  Get,
  Injectable,
  Module,
  UseFilters,
  UseGuards,
  type CanActivate,
  type ExceptionFilter,
  type ExecutionContext,
} from "@aponiajs/common";

@Injectable()
class AuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    return context.switchToHttp().getRequest().headers.authorization === "Bearer secret";
  }
}

class UserMissingError extends Error {}

@Catch(UserMissingError)
@Injectable()
class UserMissingFilter implements ExceptionFilter {
  catch(): unknown {
    return new Response("No such user.", { status: 404 });
  }
}

@Controller("users")
@UseGuards(AuthGuard)
export class UsersController {
  @Get(":id")
  @UseFilters(UserMissingFilter)
  read(): string {
    throw new UserMissingError("no such user");
  }
}

@Module({
  controllers: [UsersController],
  providers: [AuthGuard, UserMissingFilter],
})
export class UsersModule {}
```

The decorators on a controller class apply to every route it declares; the ones
on a method apply to that route alone and run after their controller's. A guard
returning `false` refuses the request with a Problem Details `403`. An
interceptor declares `interceptBefore` and `interceptAfter` instead of Nest's
`next.handle()`, and `interceptBefore` cannot short-circuit on the old
pipeline; on the single-pass pipeline (`singlePassPipeline: true`) a return
value other than `undefined` short-circuits the request instead — see the
[single-pass pipeline guide](../../docs/build/single-pass-pipeline.md). A filter that
returns `undefined` or `null` declines, so the next entry in the route's error
path is consulted; every other value answers. Guards, interceptors, and filters
are handed an `ExecutionContext` or
an `ArgumentsHost` whose `getContext()` and `switchToHttp().getRequest()` answer
the request's `RouteContext`.

This package records the declarations and publishes the contracts; the platform
resolves each enhancer as a provider while the controller mounts, so an enhancer
that is not declared fails the boot with `MISSING_PROVIDER`. The
[enhancers guide](../../docs/build/enhancers.md) covers precedence, resolution, and the
default filter.

## Pipes and parameter transformation

Parameter transformation and validation pipes implement `PipeTransform`:

```ts
import {
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  Query,
  UsePipes,
  type ArgumentMetadata,
  type PipeTransform,
} from "@aponiajs/common";

@Controller("items")
export class ItemsController {
  @Get(":id")
  findOne(@Param("id", ParseIntPipe) id: number) {
    return { id, isNumber: typeof id === "number" };
  }

  @Get()
  findPage(@Query("page", new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return { page };
  }
}
```

Built-in transformation pipes:

- `ParseIntPipe`: parses string into integer or throws 400 Bad Request.
- `ParseFloatPipe`: parses string into floating-point number.
- `ParseBoolPipe`: parses boolean strings (`"true"`, `"false"`).
- `ParseUUIDPipe`: validates standard UUID string format.
- `ParseEnumPipe`: validates that a value is a member of a declared enum.
- `ParseArrayPipe`: splits a delimited string (default `,`) into an array.
- `ParseDatePipe`: transforms a date string, timestamp, or `Date` into a `Date`; a day past its month's end is refused rather than rolled forward.
- `ParseFilePipe`: validates an uploaded file's presence, size, and media type.
- `DefaultValuePipe`: supplies a fallback default when input is `undefined` or `null`.

Method-level and controller-level pipes can be attached via `@UsePipes()`.

## Custom Parameter Decorators & Reflector

Extract custom request properties using `createParamDecorator`:

```ts
import { createParamDecorator, SetMetadata, Reflector } from "@aponiajs/common";

export const CurrentUser = createParamDecorator((data: string | undefined, ctx) => {
  const user = (ctx as any).user;
  return data ? user?.[data] : user;
});

export const Roles = (...roles: string[]) => SetMetadata("roles", roles);
```

## Route Middleware

Route middleware implements `AponiaMiddleware` and is configured via module `configure(consumer)` seams:

```ts
import {
  Injectable,
  Module,
  type AponiaMiddleware,
  type AponiaModule,
  type MiddlewareConsumer,
  type RouteContext,
} from "@aponiajs/common";

@Injectable()
export class LoggerMiddleware implements AponiaMiddleware {
  async use(context: RouteContext, next: () => Promise<unknown>): Promise<unknown> {
    console.log(`[Request] ${context.request.method} ${context.request.url}`);
    return await next();
  }
}

@Module({
  controllers: [UsersController],
  providers: [LoggerMiddleware],
})
export class AppModule implements AponiaModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(LoggerMiddleware).exclude("public/*").forRoutes(UsersController);
  }
}
```

## WebSocket gateways

`@WebSocketGateway()` marks a class provider as a gateway, and
`@SubscribeMessage()` maps event envelopes to methods:

```ts
import {
  MessageBody,
  Module,
  SubscribeMessage,
  WebSocketGateway,
  type WsResponse,
} from "@aponiajs/common";

@WebSocketGateway("/chat")
class ChatGateway {
  @SubscribeMessage("chat.send")
  send(@MessageBody("text") text: string): WsResponse<string> {
    return { event: "chat.message", data: text };
  }
}

@Module({ providers: [ChatGateway] })
class ChatModule {}
```

`@ConnectedSocket()` injects the platform socket, `@WebSocketServer()` injects
the native server, and `OnGatewayInit`, `OnGatewayConnection`, and
`OnGatewayDisconnect` describe lifecycle methods without importing a platform.
The [WebSocket guide](../../docs/platforms/websockets.md) documents the wire protocol and
Elysia runtime types.

[npm package](https://www.npmjs.com/package/@aponiajs/common) ·
[complete package catalog](../../docs/reference/packages.md)
