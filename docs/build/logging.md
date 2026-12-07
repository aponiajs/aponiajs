# Logging

AponiaJS logs startup progress, route registration, and failures through the system logger. Use the default console output to follow a boot, select the levels that reach your logs, or pass a `LoggerService` to send events to your own sink. Application providers can inject the same logger.

An Elysia application can produce the following output when it starts. Process IDs, timestamps, and elapsed times vary with each run.

```text
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [AponiaFactory] Starting Aponia application...
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [RoutesResolver] Booting GreetingModule from the generated module descriptors, so the declared graph serves this application. +1ms
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [InstanceLoader] GreetingModule dependencies initialized +2ms
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [RoutesResolver] GreetingController {/greetings}: +1ms
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [RouterExplorer] Mapped {/greetings, GET} route +0ms
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [WebSocketsController] ChatGateway {/chat}: +0ms
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [WebSocketsController] Subscribed to "chat.send" message +0ms
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [AponiaApplication] Aponia application successfully started +3ms
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [AponiaApplication] Application is running on: http://localhost:3000 +0ms
```

| Context                | What to look for                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `AponiaFactory`        | The start of bootstrap.                                                                   |
| `RoutesResolver`       | The source of the module graph, artifact decisions, and the base path of each controller. |
| `InstanceLoader`       | A module whose providers were initialized.                                                |
| `RouterExplorer`       | The HTTP method and full path of a mapped route.                                          |
| `WebSocketsController` | A gateway path and the message events it handles.                                         |
| `AponiaApplication`    | Readiness, the bound URL, or a failure from `listen()`.                                   |

Read `RoutesResolver` when a build artifact appears out of sync with the source. Generated invokers and module descriptors carry the framework version. A version mismatch falls back to runtime work. A descriptor artifact also needs a declaration for the root module. Adoption checks the artifact's version and shape. An accepted descriptor artifact can still omit routes added since the last build. See the [CLI build reference](../tooling/cli.md#build) for artifact selection and fallback.

After a successful `listen()`, `getUrl()` returns the URL reported by the Elysia server. Calling it before the server starts throws `APPLICATION_NOT_LISTENING`.

```ts
await application.listen(3000);
console.log(application.getUrl());
```

## Application options

Set `logger` when creating the application. Omit the option to use default logging. Use `false` to silence system logs, or pass levels to control verbosity.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule);
```

This boot logs startup using the default console format. To suppress that output in a test, create the application with the following option.

```ts
const application = await AponiaFactory.create(AppModule, {
  logger: false,
});
```

The supported levels are `fatal`, `error`, `warn`, `log`, `debug`, and `verbose`, in order from least to most verbose. Levels cascade. Including `log` enables `warn`, `error`, and `fatal` too.

```ts
const application = await AponiaFactory.create(AppModule, {
  logger: ["error", "warn", "log"],
});
```

## Console logger

Pass a `ConsoleLogger` to control the output format. The following example labels the application `Orders`, turns off terminal colors, and includes elapsed time between log calls.

```ts
import { ConsoleLogger } from "@aponiajs/common";

const application = await AponiaFactory.create(AppModule, {
  logger: new ConsoleLogger({
    colors: false,
    prefix: "Orders",
    timestamp: true,
  }),
});
```

A text line includes the prefix, process ID, local timestamp, level, and message. When a context resolves, the logger prints it between the level and message. For a log collector that accepts newline-delimited JSON, enable `json`.

```ts
const application = await AponiaFactory.create(AppModule, {
  logger: new ConsoleLogger({
    json: true,
  }),
});
```

Each JSON object includes `level`, `pid`, and `timestamp`. The `context` field appears when a context resolves. If serializing a message throws, the logger writes `[unrenderable]` in the `message` field. If `JSON.stringify()` omits the value, the field is absent. This can happen when the message or its `toJSON()` result is `undefined`, a function, or a symbol. See [Custom logger](#custom-logger) for context resolution.

## Application logging

Use `Logger` to label messages with the service that emitted them. `GreetingService.createGreeting()` records one `log` message with context `GreetingService`, then returns the greeting.

```ts
import { Injectable, Logger } from "@aponiajs/common";

@Injectable()
export class GreetingService {
  private readonly logger = new Logger(GreetingService.name);

  createGreeting(): string {
    this.logger.log("Creating greeting");
    return "Hello, AponiaJS!";
  }
}
```

`Logger` writes through its own console logger. To send application messages through the logger configured at boot, inject `LOGGER`. See [Injecting the logger into providers](#injecting-the-logger-into-providers).

## Custom logger

Implement `LoggerService` to route system logs to your own sink, then pass the instance as `logger`. The methods below show the interface shape. Add the output behavior for each level your sink accepts.

```ts
import type { LoggerService } from "@aponiajs/common";

class ApplicationLogger implements LoggerService {
  log(message: unknown, ...parameters: unknown[]): void {}
  fatal(message: unknown, ...parameters: unknown[]): void {}
  error(message: unknown, ...parameters: unknown[]): void {}
  warn(message: unknown, ...parameters: unknown[]): void {}
  debug(message: unknown, ...parameters: unknown[]): void {}
  verbose(message: unknown, ...parameters: unknown[]): void {}
}

const application = await AponiaFactory.create(AppModule, {
  logger: new ApplicationLogger(),
});
```

The framework passes the subsystem name as the final argument. `ConsoleLogger` treats a final string after the message as the call's context. It otherwise falls back to the context set in its constructor or by `setContext()`. A custom logger receives the arguments supplied by the caller and can apply its own context rules.

Logging methods are called synchronously. A throw from a progress log can abort boot. Elysia protects reports of unhandled route errors, exceptions thrown by filters, `listen()` failures, shutdown hook failures, and teardown failures during signal handling. The logger can throw and the original response, error, or shutdown still proceeds. Devtools also protects the report for degraded `/aot` analysis. At these sites, a logger failure triggers a direct write to `stderr` that identifies the logger failure and the original report.

## Stating a value

Use `formatLogValue` from `@aponiajs/common` when a diagnostic needs readable text for an arbitrary value. The devtools log stream and the exception record for `/requests` use it.

| Value                         | Text                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------ |
| String                        | The original text, including line breaks.                                      |
| Function                      | Its name or `(anonymous)`.                                                     |
| `Error`                       | Its name and message. The stack is omitted.                                    |
| Other values                  | JSON when available, followed by `String(value)` as a fallback.                |
| Value that cannot be rendered | `[unrenderable]`. `ConsoleLogger` uses the same literal in its own formatting. |

## Injecting the logger into providers

Inject `LOGGER` when a provider or controller should use the configured system logger. The following provider uses the context `OrdersService` in its message.

```ts
import { Inject, Injectable, LOGGER, type LoggerService } from "@aponiajs/common";

@Injectable()
export class OrdersService {
  constructor(@Inject(LOGGER) private readonly logger: LoggerService) {}

  placeOrder() {
    this.logger.log("Order placed", "OrdersService");
  }
}
```

`LOGGER` resolves to the boot logger in every module without an import. With `logger: false`, it resolves to `NOOP_LOGGER` and discards the call. A module's own `LOGGER` provider takes precedence over the predefined token. When devtools is installed, it captures calls through the boot logger and exposes them on `/__devtools/logs`.

Run `bun test packages/common/src/services/console-logger.spec.ts packages/platform-elysia/src/injected-logger.spec.ts` to verify formatting and injection. See the [common package](../../packages/common/README.md), [Logging walkthrough](../learn/12-logging.md), and [Devtools](../services/devtools.md).
