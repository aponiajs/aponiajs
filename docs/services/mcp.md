# Model Context Protocol (MCP)

Expose application operations and data to clients that speak the Model Context
Protocol. `@aponiajs/mcp` discovers decorated provider methods as tools,
resources, and prompts. The official SDK serves those methods over HTTP or
standard input and output. The application decides which providers to expose
and how to authorize calls.

## Use it

Install the module and Zod for the tool's input schema.

```bash
bun add @aponiajs/mcp zod
```

Add `McpModule.forRoot` to the module imports, and add the class declaring tools
to its providers. Save this example as `src/main.ts`.

```ts
import { Injectable, Module } from "@aponiajs/common";
import { McpModule, Tool, type McpContext } from "@aponiajs/mcp";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { z } from "zod";

@Injectable()
export class OrdersTools {
  @Tool({
    description: "Find one order",
    inputSchema: z.object({ orderId: z.string() }),
  })
  findOrder({ orderId }: { orderId: string }, _context: McpContext): string {
    return `order-${orderId}`;
  }
}

@Module({
  imports: [McpModule.forRoot({ name: "cat-store", version: "1.0.0" })],
  providers: [OrdersTools],
})
export class AppModule {}

const application = await AponiaFactory.create(AppModule);
await application.listen(Number(Bun.env.PORT ?? 3000));
```

Run `bun run src/main.ts`. Connect an MCP client to
`http://localhost:3000/mcp` over Streamable HTTP. After initialization,
`tools/list` includes `findOrder`. A `tools/call` for `findOrder` with
`{"orderId":"42"}` returns a text content item containing `order-42`. This
checks discovery, input validation, and dispatch to the registered provider.

Use `forRootAsync` to supply server metadata from a factory. Declare `path`,
`include`, and the enhancer lists on the registration itself. The module
needs those options when it builds its definition.

## Primitives

Choose a tool for callable work, a resource for data addressed by a URI, or a
prompt for reusable instructions. A resource template lets the client
supply parts of the resource URI.

| Decorator             | Options                                                             | Method arguments   |
| --------------------- | ------------------------------------------------------------------- | ------------------ |
| `@Tool()`             | `name`, `description`, `inputSchema`, `outputSchema`, `annotations` | `(input, ctx)`     |
| `@Resource()`         | `uri`, `mimeType`, `size`                                           | `(_input, ctx)`    |
| `@ResourceTemplate()` | `uriTemplate`, `mimeType`                                           | `(variables, ctx)` |
| `@Prompt()`           | `name`, `description`, `argsSchema`                                 | `(args, ctx)`      |

Tools and prompts default to the method name. Names must contain 1 to 128
characters from `A-Z a-z 0-9 _ - .`. Discovery raises `INVALID_MCP_PRIMITIVE`
for an invalid name and `DUPLICATE_MCP_PRIMITIVE` for a duplicate entry. Use
`include` to limit discovery to selected modules in the graph. If none match,
discovery contributes no primitives.

`McpContext` gives a provider the `kind`, `name`, `uri`, `transport`,
`requestInfo`, `request`, `signal`, and the SDK context.

## Auto-expose controller routes

Derive MCP tools from controller routes instead of decorating provider
methods. `autoExpose.allow` names the controller classes whose routes become
tools. A controller outside the list has no MCP primitive, and without
`autoExpose` no route is auto-exposed. Every route of an allowlisted
controller becomes one tool named `<controller>.<method>`: the controller name
without its `Controller` suffix, lowercased, plus the method name. A
Server-Sent Events route has no tool equivalent and is skipped.

```ts
import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  Post,
  Validation,
  type InferValidatorOutput,
} from "@aponiajs/common";
import { McpModule } from "@aponiajs/mcp";
import { z } from "zod";

const createCatSchema = z.object({ name: z.string().min(1) });

@Validation(createCatSchema)
class CreateCat {}
interface CreateCat extends InferValidatorOutput<typeof createCatSchema> {}

@Controller("cats")
export class CatsController {
  @Get("/")
  findAll(): readonly string[] {
    return ["tom", "felix"];
  }

  @Get(":id")
  findOne(@Param("id") id: string): string {
    return `cat-${id}`;
  }

  @Post("/", { body: CreateCat })
  create(@Body() body: CreateCat): { id: string; name: string } {
    return { id: "new", name: body.name };
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: "cat-store",
      version: "1.0.0",
      autoExpose: { allow: [CatsController] },
    }),
  ],
  controllers: [CatsController],
})
export class AppModule {}
```

After initialization, `tools/list` includes `cats.findAll`, `cats.findOne`,
and `cats.create`. A `tools/call` for `cats.findOne` with `{"id":"42"}`
returns a text content item containing `cat-42`. A `tools/call` for
`cats.create` with `{"name":"Whiskers"}` returns
`{"id":"new","name":"Whiskers"}`.

The tool input is one flat object. Path parameters arrive by name as strings
and are required. Query and body properties arrive under the names their route
validators declare, and the route's validators run on the call: a body that
fails validation answers as a tool error with `isError: true`.

The route's guards run on the MCP call exactly as they run on the HTTP call:
module guards first, then the controller's class guards, then the method
guards. An unauthenticated call to a guarded route is refused — over HTTP the
call answers a tool error whose text contains `refused`, and a direct
invocation throws an `HttpError` with status `403`.

What does not transfer:

- Route pipes do not run on MCP calls. Only the module's `pipes` list runs;
  slot validation replaces the route pipes.
- A request-scoped controller has no instance outside a request, so
  allowlisting one fails the boot with `MISSING_REQUEST_CONTEXT`.
- View rendering does not apply over MCP; the handler's return value is used
  directly.

Discovery fails the boot when the allowlist cannot be honored: a non-class
entry raises `INVALID_MCP_OPTIONS`; a duplicate tool name — including a
collision with a decorated `@Tool` — raises `DUPLICATE_MCP_PRIMITIVE`; a route
whose query or body schema is not an object schema, whose path parameter
shares a name with a query or body property, or whose params schema names a
property outside the path raises `INVALID_MCP_PRIMITIVE`.

## Enhancers

Attach enhancers to check access, transform the call input, or handle a failure.
A call uses the following order.

1. Guards from the module registration, then the class, then the method.
2. The `interceptBefore` halves of interceptors.
3. Pipes with the input bound as the call body.
4. The provider method.
5. The `interceptAfter` halves in reverse order.

When a pipe or the provider method throws, filters run from method to class
to module. A filter that handles the error supplies the result.

`ExecutionContext.getType()` returns `"mcp"`. Use
`McpExecutionContext.create(context)` to call `getInput()`, `getKind()`,
`getName()`, `getRequest()`, or `getMcpContext()`. Read protocol arguments
through `switchToRpc()`. Calling `switchToWs()` raises
`UNSUPPORTED_ARGUMENT_HOST`.

Configure MCP enhancers on `McpModule.forRoot` when they should apply across
the endpoint. The globals passed to `AponiaFactory.create` scope to the HTTP
application. [Enhancers](../learn/08-enhancers.md)

## Transports

### HTTP

Use HTTP for clients that connect to a running application. `path` defaults
to `/mcp`. Set it to `false` for an application that serves MCP only over
standard input and output. Each HTTP request gets its own SDK server and
transport. They close when the response ends. With HTTP enabled, a platform
missing `http` or `streaming` fails boot with `UNSUPPORTED_PLATFORM_FEATURE`.

| Option                    | Effect                                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `http.allowedOrigins`     | Matches the hostname parsed from the browser's `Origin` header. The default list is `localhost`, `127.0.0.1`, and `[::1]`. A disallowed origin returns `403`. |
| `http.allowedHosts`       | Checks the hostname in the request URL when configured. A disallowed hostname returns `403`.                                                                  |
| `http.maxRequestBodySize` | Limits the body the SDK reads to 4 MiB by default. The framework also checks a declared content length. An oversized body returns `413`.                      |

Configure `http.allowedHosts` to allow only the public hostnames that should
serve MCP. Keep origin checks enabled and configure MCP guards for operations
that require authorization.

### Stdio

Use standard input and output for a local client that starts the process.
Move the `AppModule` and `OrdersTools` declarations with their imports into
`src/app.module.ts` and set `path: false` in `McpModule.forRoot`. Replace the
HTTP bootstrap in `src/main.ts` with the stdio bootstrap below.

```ts
import { listenMcpStdio } from "@aponiajs/mcp";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, { logger: false });
await listenMcpStdio(application);
```

Keep stdout for MCP protocol frames. Send diagnostics to stderr. Use
`serveMcpStdio` when the application owns the loop and needs the SDK handle.

## How it is neutral

The HTTP registration mounts a controller that delegates to the SDK's fetch
handler. The stdio entrypoints use the same discovery plan from the application
container. The HTTP registration works on Elysia, Hono, H3, and the serverless
Web Fetch handler. [Platform parity](../platforms/platform-parity.md)

## Verification

```bash
bun test packages/mcp
bun test examples/mcp/test/mcp.e2e-spec.ts
bun run check
```

[Package README](../../packages/mcp/README.md) ·
[Official MCP server SDK](https://www.npmjs.com/package/@modelcontextprotocol/server) ·
[Package catalog](../reference/packages.md)
