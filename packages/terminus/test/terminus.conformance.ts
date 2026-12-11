import { describe, expect, test } from "vite-plus/test";
import { Module } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import {
  HealthCheckError,
  HealthCheckService,
  MemoryHealthIndicator,
  TerminusModule,
} from "@aponiajs/terminus";

describe("@aponiajs/terminus conformance", () => {
  test("runs MemoryHealthIndicator through HealthCheckService", async () => {
    @Module({
      imports: [TerminusModule.forRoot()],
    })
    class AppModule {}

    const app = await AponiaFactory.createApplicationContext(AppModule, { logger: false });
    try {
      const health = app.get(HealthCheckService);
      const memory = app.get(MemoryHealthIndicator);
      const result = await health.check([() => memory.checkHeap("heap", 2 * 1024 * 1024 * 1024)]);
      expect(result.status).toBe("ok");
    } finally {
      await app.close();
    }
  });

  test("reports shutting_down while SIGTERM shutdown is postponed", async () => {
    @Module({
      imports: [TerminusModule.forRoot({ gracefulShutdownTimeoutMs: 40 })],
    })
    class AppModule {}

    const app = await AponiaFactory.createApplicationContext(AppModule, { logger: false });
    const health = app.get(HealthCheckService);
    await expect(health.check([])).resolves.toMatchObject({ status: "ok" });

    let closeFinished = false;
    const closing = app.close("SIGTERM").then(() => {
      closeFinished = true;
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(closeFinished).toBe(false);

      let error: unknown;
      try {
        await health.check([]);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(HealthCheckError);
      expect((error as HealthCheckError).causes).toMatchObject({ status: "shutting_down" });
    } finally {
      await closing;
    }
    expect(closeFinished).toBe(true);
  });
});
