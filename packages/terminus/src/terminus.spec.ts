import { describe, expect, test } from "bun:test";
import { AponiaError, Controller, Get, Injectable, Module } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import {
  DiskHealthIndicator,
  HealthCheck,
  HealthCheckError,
  HealthCheckService,
  HealthIndicatorService,
  HttpHealthIndicator,
  isHealthCheckMethod,
  MemoryHealthIndicator,
  TerminusModule,
} from "./index.ts";

describe("@aponiajs/terminus", () => {
  test("aggregates healthy indicators and serves 200 OK", async () => {
    @Injectable()
    class CustomIndicator {
      constructor(private readonly indicator: HealthIndicatorService) {}

      isHealthy(key: string) {
        return this.indicator.check(key).up({ region: "local" });
      }
    }

    @Controller("health")
    class HealthController {
      constructor(
        private readonly health: HealthCheckService,
        private readonly memory: MemoryHealthIndicator,
        private readonly disk: DiskHealthIndicator,
        private readonly custom: CustomIndicator,
      ) {}

      @Get("/")
      @HealthCheck()
      check() {
        return this.health.check([
          () => this.memory.checkHeap("heap", 1024 * 1024 * 1024),
          () => this.memory.checkRSS("rss", 2 * 1024 * 1024 * 1024),
          () => this.disk.checkStorage("disk", { path: "/", thresholdPercent: 0.99 }),
          () => this.custom.isHealthy("custom"),
        ]);
      }
    }

    @Module({
      imports: [TerminusModule.forRoot()],
      controllers: [HealthController],
      providers: [CustomIndicator],
    })
    class AppModule {}

    expect(isHealthCheckMethod(HealthController.prototype, "check")).toBe(true);

    const app = await AponiaFactory.create(AppModule, { logger: false });
    try {
      const response = await app.handle(new Request("http://localhost/health"));
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        status: string;
        info: Record<string, { status: string }>;
      };
      expect(body.status).toBe("ok");
      expect(body.info["custom"]?.status).toBe("up");
    } finally {
      await app.close();
    }
  });

  test("returns 503 Service Unavailable with error details when an indicator fails", async () => {
    @Controller("health")
    class FailingHealthController {
      constructor(
        private readonly health: HealthCheckService,
        private readonly memory: MemoryHealthIndicator,
        private readonly indicator: HealthIndicatorService,
      ) {}

      @Get("fail")
      @HealthCheck()
      checkFail() {
        return this.health.check([
          () => this.memory.checkHeap("heap", 1),
          () => this.memory.checkRSS("rss", 1),
          () => this.indicator.check("db").down({ reason: "timeout" }),
          () => {
            throw new Error("unexpected boom");
          },
        ]);
      }
    }

    @Module({
      imports: [TerminusModule.forRootAsync({ useFactory: async () => ({}) })],
      controllers: [FailingHealthController],
    })
    class AppModule {}

    const app = await AponiaFactory.create(AppModule, { logger: false });
    try {
      const response = await app.handle(new Request("http://localhost/health/fail"));
      expect(response.status).toBe(503);
      const body = (await response.json()) as {
        status: string;
        error: Record<string, { status: string }>;
      };
      expect(body.status).toBe("error");
      expect(body.error["heap"]?.status).toBe("down");
      expect(body.error["rss"]?.status).toBe("down");
      expect(body.error["db"]?.status).toBe("down");
    } finally {
      await app.close();
    }
  });

  test("reports shutting_down immediately on SIGTERM and postpones shutdown", async () => {
    const health = new HealthCheckService({ gracefulShutdownTimeoutMs: 40 });
    let indicatorCalls = 0;
    const indicator = () => {
      indicatorCalls += 1;
      return { app: { status: "up" as const } };
    };

    expect(await health.check([indicator])).toMatchObject({ status: "ok" });

    let shutdownFinished = false;
    const shutdown = health.beforeApplicationShutdown("SIGTERM").then(() => {
      shutdownFinished = true;
    });
    await Bun.sleep(5);
    expect(shutdownFinished).toBe(false);

    const duringShutdown = await captureHealthCheckError(health.check([indicator]));
    expect(duringShutdown.status).toBe(503);
    expect(duringShutdown.causes).toEqual({
      status: "shutting_down",
      info: {},
      error: {},
      details: {},
    });
    expect(indicatorCalls).toBe(1);

    await shutdown;
    expect(shutdownFinished).toBe(true);
    expect(await settlesWithin(health.beforeApplicationShutdown("SIGTERM"), 5)).toBe(true);
  });

  test("does not delay shutdown for the default, SIGINT, or a manual close", async () => {
    const cases = [
      new HealthCheckService(),
      new HealthCheckService({ gracefulShutdownTimeoutMs: 40 }),
      new HealthCheckService({ gracefulShutdownTimeoutMs: 40 }),
    ] as const;
    const signals = ["SIGTERM", "SIGINT", undefined] as const;

    for (const [index, health] of cases.entries()) {
      expect(await health.check([])).toMatchObject({ status: "ok" });
      expect(await settlesWithin(health.beforeApplicationShutdown(signals[index]), 5)).toBe(true);
      const error = await captureHealthCheckError(health.check([]));
      expect(error.causes).toMatchObject({ status: "shutting_down" });
    }
  });

  test("keeps indicator details when shutdown begins during a check", async () => {
    const healthy = new HealthCheckService();
    const healthyError = await captureHealthCheckError(
      healthy.check([
        async () => {
          await healthy.beforeApplicationShutdown("SIGINT");
          return { app: { status: "up" as const } };
        },
      ]),
    );
    expect(healthyError.causes).toEqual({
      status: "shutting_down",
      info: { app: { status: "up" } },
      error: {},
      details: { app: { status: "up" } },
    });

    const failing = new HealthCheckService();
    const failingError = await captureHealthCheckError(
      failing.check([
        async () => {
          await failing.beforeApplicationShutdown("SIGINT");
          return { app: { status: "down" as const } };
        },
      ]),
    );
    expect(failingError.causes).toMatchObject({
      status: "error",
      error: { app: { status: "down" } },
    });
  });

  test("rejects an invalid graceful shutdown timeout", () => {
    for (const gracefulShutdownTimeoutMs of [
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      2_147_483_648,
    ]) {
      let error: unknown;
      try {
        new HealthCheckService({ gracefulShutdownTimeoutMs });
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(AponiaError);
      expect((error as AponiaError).code).toBe("INVALID_CONFIGURATION_VALUE");
    }
  });

  test("serves shutting_down while a SIGTERM close is postponed", async () => {
    @Controller("health")
    class HealthController {
      constructor(private readonly health: HealthCheckService) {}

      @Get("/")
      @HealthCheck()
      check() {
        return this.health.check([() => ({ app: { status: "up" as const } })]);
      }
    }

    @Module({
      imports: [TerminusModule.forRoot({ gracefulShutdownTimeoutMs: 40 })],
      controllers: [HealthController],
    })
    class AppModule {}

    const app = await AponiaFactory.create(AppModule, { logger: false });
    const before = await app.handle(new Request("http://localhost/health"));
    expect(before.status).toBe(200);

    let closeFinished = false;
    const closing = app.close(true, "SIGTERM").then(() => {
      closeFinished = true;
    });
    try {
      await Bun.sleep(5);
      expect(closeFinished).toBe(false);
      const during = await app.handle(new Request("http://localhost/health"));
      expect(during.status).toBe(503);
      expect(await during.json()).toMatchObject({ status: "shutting_down" });
    } finally {
      await closing;
    }
    expect(closeFinished).toBe(true);
  });

  test("uses the default timeout for a bare module and async options when registered", async () => {
    @Module({ imports: [TerminusModule] })
    class BareAppModule {}

    const bare = await AponiaFactory.createApplicationContext(BareAppModule, { logger: false });
    try {
      const health = bare.get(HealthCheckService);
      expect(await health.check([])).toMatchObject({ status: "ok" });
      expect(await settlesWithin(bare.close("SIGTERM"), 5)).toBe(true);
      const error = await captureHealthCheckError(health.check([]));
      expect(error.causes).toMatchObject({ status: "shutting_down" });
    } finally {
      await bare.close();
    }

    @Module({
      imports: [
        TerminusModule.forRootAsync({
          useFactory: async () => ({ gracefulShutdownTimeoutMs: 40 }),
        }),
      ],
    })
    class AsyncAppModule {}

    const configured = await AponiaFactory.createApplicationContext(AsyncAppModule, {
      logger: false,
    });
    try {
      const health = configured.get(HealthCheckService);
      const shutdown = health.beforeApplicationShutdown("SIGTERM");
      await Bun.sleep(5);
      const error = await captureHealthCheckError(health.check([]));
      expect(error.causes).toMatchObject({ status: "shutting_down" });
      await shutdown;
    } finally {
      await configured.close();
    }
  });

  test("HttpHealthIndicator probes local server and reports failures cleanly", async () => {
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        if (new URL(req.url).pathname === "/fail") {
          return new Response("bad", { status: 500 });
        }
        return new Response("ok", { status: 200 });
      },
    });

    try {
      const http = new HttpHealthIndicator();
      const ok = await http.pingCheck("api", `http://127.0.0.1:${server.port}/ok`);
      expect(ok["api"]?.status).toBe("up");

      let failError: unknown;
      try {
        await http.pingCheck("api", `http://127.0.0.1:${server.port}/fail`);
      } catch (error) {
        failError = error;
      }
      expect(failError).toBeInstanceOf(HealthCheckError);

      let unreachableError: unknown;
      try {
        await http.pingCheck("unreachable", "http://127.0.0.1:1/unreachable", { timeout: 100 });
      } catch (error) {
        unreachableError = error;
      }
      expect(unreachableError).toBeInstanceOf(HealthCheckError);
    } finally {
      await server.stop(true);
    }
  });

  test("DiskHealthIndicator throws HealthCheckError when threshold is exceeded", async () => {
    const disk = new DiskHealthIndicator();
    let diskError: unknown;
    try {
      await disk.checkStorage("disk", { path: "/", threshold: 1 });
    } catch (error) {
      diskError = error;
    }
    expect(diskError).toBeInstanceOf(HealthCheckError);
  });
});

async function captureHealthCheckError(check: Promise<unknown>): Promise<HealthCheckError> {
  try {
    await check;
  } catch (error) {
    if (error instanceof HealthCheckError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected the health check to throw HealthCheckError.");
}

async function settlesWithin(promise: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  return await Promise.race([promise.then(() => true), Bun.sleep(timeoutMs).then(() => false)]);
}
