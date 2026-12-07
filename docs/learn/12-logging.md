# 12 · Logging

**Use when:** you need to see what the framework did at startup or why a request failed.

The system logger reports when the application initializes modules and mounts their routes. Each message includes a context that identifies where it came from. Use those messages to follow startup or trace a request error.

A startup log for a greetings application looks like this. The timestamp and elapsed time vary. Read the `RouterExplorer` line to find the method and full path, then use the address from the final line to send the request.

```text
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [InstanceLoader] GreetingModule dependencies initialized +2ms
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [RoutesResolver] GreetingController {/greetings}: +1ms
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [RouterExplorer] Mapped {/greetings, GET} route +0ms
[Aponia] 4210 - 07/25/2026, 10:30:00 AM     LOG [AponiaApplication] Application is running on: http://localhost:3000 +0ms
```

`AponiaFactory` reports the start of bootstrap. `InstanceLoader` reports initialized modules, and `RoutesResolver` reports controllers and their base paths. `AponiaApplication` reports readiness and failures from `listen()`. Once `listen()` succeeds, `application.getUrl()` returns the address from the running server. An earlier call throws `APPLICATION_NOT_LISTENING`.

## Configuration

Set the `logger` option on `AponiaFactory.create()` when the default output is too verbose for a test or needs to go to your application's log sink. For example, this bootstrap keeps only errors and fatal messages. Use your own root module in `src/app.module.ts`.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, { logger: ["error"] });
await application.listen(3000);
```

| `logger` option            | Effect                                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Omitted                    | Uses the default system logger.                                                                                                        |
| `false`                    | Silences system output. Use this for tests that make no assertions about logs.                                                         |
| An array of levels         | Sets a verbosity threshold. For example, `log` includes `warn`, `error`, and `fatal`.                                                  |
| A `LoggerService` instance | Sends system logs to your implementation. Implement `log`, `fatal`, `error`, and `warn`. You can also implement `debug` and `verbose`. |

Run `bun run example:basic` from the framework repository and find the mapped `GET` route and the listening address in its output. For custom loggers, JSON output, and artifact diagnostics, see the [logging guide](../build/logging.md) and the [common package](../../packages/common/README.md).

**Previous** [11 · Errors](./11-errors.md) · **Next** [13 · Native plugins](./13-native-plugins.md)
