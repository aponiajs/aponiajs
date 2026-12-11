# @aponiajs/terminus

```bash
bun add @aponiajs/terminus@alpha
```

Nest-compatible Terminus health checks and indicators for AponiaJS.

## Usage

```ts
import { Controller, Get, Module } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import {
  DiskHealthIndicator,
  HealthCheck,
  HealthCheckService,
  HttpHealthIndicator,
  MemoryHealthIndicator,
  TerminusModule,
} from "@aponiajs/terminus";

@Controller("health")
class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly http: HttpHealthIndicator,
    private readonly memory: MemoryHealthIndicator,
    private readonly disk: DiskHealthIndicator,
  ) {}

  @Get()
  @HealthCheck()
  check() {
    return this.health.check([
      () => this.memory.checkHeap("memory_heap", 512 * 1024 * 1024),
      () => this.disk.checkStorage("storage", { path: "/", thresholdPercent: 0.99 }),
      () => this.http.pingCheck("payments_api", "https://payments.internal/health"),
    ]);
  }
}

@Module({
  imports: [TerminusModule.forRoot()],
  controllers: [HealthController],
})
class AppModule {}

const app = await AponiaFactory.create(AppModule);
```

Point `pingCheck` at a dependency the application relies on, not at the
application's own health route: the check runs inside that route, so
probing itself only proves the process can answer its own request.

## Indicators

`TerminusModule` provides `HealthCheckService` and three built-in
indicators. Inject the ones you use:

| Indicator               | Checks                                                                                                                                                                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MemoryHealthIndicator` | `checkHeap(key, bytes)` and `checkRSS(key, bytes)` report `"down"` when heap or resident memory exceeds the byte threshold.                                                                                                            |
| `DiskHealthIndicator`   | `checkStorage(key, { path, thresholdPercent?, threshold? })` reports `"down"` when the used fraction of `path` exceeds `thresholdPercent` (0–1) or the used bytes exceed `threshold`.                                                  |
| `HttpHealthIndicator`   | `pingCheck(key, url, options?)` reports `"up"` for a 2xx response. `responseCheck(key, url, callback, options?)` validates the `Response` with your predicate instead. Options: `timeout` (ms, default 5000), `method`, and `headers`. |

For a custom indicator, inject `HealthIndicatorService` and return
`check(key).up(data?)` or `check(key).down(data?)` from the indicator
function; the optional `data` record is merged into the result entry. The
abstract `HealthIndicator` base class offers the same shape through its
protected `getStatus(key, isHealthy, data?)` helper.

## Response shape

`HealthCheckService.check([...])` runs every indicator in parallel and
aggregates a `HealthCheckResult`:

```json
{
  "status": "ok",
  "info": { "memory_heap": { "status": "up" } },
  "error": {},
  "details": { "memory_heap": { "status": "up" } }
}
```

`details` holds every indicator's entry; `info` holds the `"up"` entries
and `error` the `"down"` ones. When any indicator reports `"down"` or
throws, `check()` throws a `HealthCheckError` carrying the same payload
with `status: "error"`; the error renders as HTTP `503` with the result as
the JSON body, so a `@HealthCheck()` route answers `200` when healthy and
`503` when not. Once application shutdown begins, the status is
`"shutting_down"` and the route also answers `503`; see
[Graceful shutdown](#graceful-shutdown).

## Async registration

`TerminusModule.forRootAsync()` accepts `imports`, `inject`, and a
`useFactory` returning `TerminusModuleOptions`, for options that come from
injected providers:

```ts
@Module({
  imports: [
    TerminusModule.forRootAsync({
      useFactory: () => ({ gracefulShutdownTimeoutMs: 5000 }),
    }),
  ],
  controllers: [HealthController],
})
class AppModule {}
```

## Graceful shutdown

`gracefulShutdownTimeoutMs` postpones application shutdown after `SIGTERM`
so an orchestrator can stop routing new traffic while in-flight requests
finish. It defaults to `0`. As soon as shutdown begins, `check()` reports
`status: "shutting_down"` with HTTP `503`; on `SIGTERM`, the listener then
stays open for the configured delay before teardown continues. Set the delay
slightly longer than the readiness-check interval. Other signals, such as
`SIGINT`, and a manual `close()` report `"shutting_down"` without applying
the delay. This matches NestJS Terminus; see the
[NestJS health-check documentation](https://docs.nestjs.com/recipes/terminus).

```ts
@Module({
  imports: [TerminusModule.forRoot({ gracefulShutdownTimeoutMs: 5000 })],
  controllers: [HealthController],
})
class AppModule {}

const app = await AponiaFactory.create(AppModule);
app.enableShutdownHooks();
await app.listen(3000);
```

Shutdown hooks must be enabled for a process signal to reach Terminus:
call `enableShutdownHooks()` as above, or pass
`listen(port, { shutdownSignals: true })`. The timeout must be a finite
number from `0` to `2147483647`; an invalid value fails boot with
`INVALID_CONFIGURATION_VALUE`.

## Terminus checks vs the built-in probes

The platform factories also accept `health: true`, which mounts
`GET /health/live` and `GET /health/ready` outside the module graph. Those
built-in probes answer only whether the process can respond and whether it
is ready for traffic (readiness flips to `503` when shutdown begins); they
run no dependency checks. Terminus is the application-level complement: a
controller route you own, running the indicator checks you declare —
memory, disk, downstream HTTP services, and custom checks — with the
aggregated result above. Use the built-in probes for orchestrator
liveness/readiness and a Terminus route when the answer must reflect the
health of the application's dependencies. See
[Lifecycle](../../docs/build/lifecycle.md) for the built-in probes and the
[complete package catalog](../../docs/reference/packages.md) for every
package.
