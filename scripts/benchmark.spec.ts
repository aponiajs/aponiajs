import { describe, expect, test } from "bun:test";
import {
  createBenchmarkApplication,
  formatBenchmarkResult,
  listenBenchmarkCases,
  runBenchmark,
  runSoak,
} from "./benchmark.ts";

describe("benchmark suite", () => {
  test("reports one finite measurement per case", async () => {
    const results = await runBenchmark({ iterations: 3, warmup: 1 });

    expect(results).toHaveLength(10);
    expect(new Set(results.map((result) => result.name)).size).toBe(results.length);
    for (const result of results) {
      expect(result.iterations).toBe(3);
      expect(Number.isFinite(result.opsPerSecond)).toBe(true);
      expect(result.opsPerSecond).toBeGreaterThan(0);
      expect(Object.isFrozen(result)).toBe(true);
    }
    expect(Object.isFrozen(results)).toBe(true);
  });

  test("the failure-path cases answer the statuses they measure", async () => {
    const app = await createBenchmarkApplication();
    try {
      const denied = await app.handle(new Request("http://localhost/bench/denied"));
      expect(denied.status).toBe(403);

      const boom = await app.handle(new Request("http://localhost/bench/boom"));
      expect(boom.status).toBe(500);

      const intercepted = await app.handle(new Request("http://localhost/bench/intercepted"));
      expect(intercepted.status).toBe(200);
    } finally {
      await app.close();
    }
  });

  test("the listen cases answer over a real socket on every platform", async () => {
    const listening = await listenBenchmarkCases();
    try {
      expect(listening.cases).toHaveLength(3);
      expect(listening.cases.map((benchmarkCase) => benchmarkCase.name)).toEqual([
        "GET /bench/plain over HTTP (Elysia)",
        "GET /bench/plain over HTTP (Hono)",
        "GET /bench/plain over HTTP (H3)",
      ]);
      for (const benchmarkCase of listening.cases) {
        expect(await benchmarkCase.run()).toBe(200);
      }
    } finally {
      await listening.close();
    }
  });

  test("formats one result as a single aligned line", () => {
    const line = formatBenchmarkResult({
      name: "container.get (singleton)",
      iterations: 2_000,
      opsPerSecond: 1_234_567,
    });

    expect(line).toContain("container.get (singleton)");
    expect(line).toContain("1234567 ops/s");
    expect(line).toContain("(2000 iterations)");
  });

  test("reports requests, failures, throughput, and tail latency", async () => {
    const soak = await runSoak({ seconds: 0.05, concurrency: 2 });

    expect(soak.requests).toBeGreaterThan(0);
    expect(soak.failures).toBe(0);
    expect(soak.requestsPerSecond).toBeGreaterThan(0);
    expect(soak.p50Ms).toBeGreaterThanOrEqual(0);
    expect(soak.p99Ms).toBeGreaterThanOrEqual(soak.p50Ms);
    expect(Object.isFrozen(soak)).toBe(true);
  });

  test("reports an empty run when the deadline has already passed", async () => {
    const soak = await runSoak({ seconds: 0, concurrency: 1 });

    expect(soak.requests).toBe(0);
    expect(soak.p50Ms).toBe(0);
    expect(soak.p99Ms).toBe(0);
  });
});
