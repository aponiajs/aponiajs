import { describe, expect, test } from "bun:test";
import {
  compareBenchmarkResults,
  createBenchmarkApplication,
  formatBenchmarkResult,
  formatInterleavedResult,
  listenBenchmarkCases,
  medianOf,
  runBenchmark,
  runInterleavedComparison,
  runSoak,
} from "./benchmark.ts";

describe("medianOf", () => {
  test("returns the middle value of an odd sample", () => {
    expect(medianOf([3, 1, 2])).toBe(2);
  });

  test("returns the mean of the two middle values of an even sample", () => {
    expect(medianOf([1, 2, 3, 4])).toBe(2.5);
  });

  test("returns the only value of a single sample", () => {
    expect(medianOf([7])).toBe(7);
  });

  test("refuses an empty sample", () => {
    expect(() => medianOf([])).toThrow("medianOf requires at least one value.");
  });
});

describe("compareBenchmarkResults", () => {
  const baseline = new Map([
    ["plain", 100_000],
    ["validated", 50_000],
  ]);

  test("passes every case at or above the threshold", () => {
    const verdict = compareBenchmarkResults(
      [
        { name: "plain", iterations: 10, opsPerSecond: 100_000 },
        { name: "validated", iterations: 10, opsPerSecond: 50_000 },
      ],
      baseline,
      0.1,
    );

    expect(verdict.passed).toBe(true);
    expect(verdict.results).toHaveLength(2);
    expect(verdict.results.every((result) => result.passed)).toBe(true);
    expect(verdict.missing).toEqual([]);
    expect(Object.isFrozen(verdict)).toBe(true);
  });

  test("passes a case exactly at the threshold boundary", () => {
    const verdict = compareBenchmarkResults(
      [{ name: "plain", iterations: 10, opsPerSecond: 90_000 }],
      new Map([["plain", 100_000]]),
      0.1,
    );

    expect(verdict.passed).toBe(true);
    expect(verdict.results[0]?.ratio).toBe(0.9);
  });

  test("fails the gate and names the regressed case", () => {
    const verdict = compareBenchmarkResults(
      [
        { name: "plain", iterations: 10, opsPerSecond: 100_000 },
        { name: "validated", iterations: 10, opsPerSecond: 40_000 },
      ],
      baseline,
      0.1,
    );

    expect(verdict.passed).toBe(false);
    expect(verdict.results.find((result) => result.name === "validated")?.passed).toBe(false);
    expect(verdict.results.find((result) => result.name === "validated")?.ratio).toBe(0.8);
    expect(verdict.results.find((result) => result.name === "plain")?.passed).toBe(true);
  });

  test("fails the gate when a baseline case was never measured", () => {
    const verdict = compareBenchmarkResults(
      [{ name: "plain", iterations: 10, opsPerSecond: 100_000 }],
      baseline,
      0.1,
    );

    expect(verdict.passed).toBe(false);
    expect(verdict.missing).toEqual(["validated"]);
  });

  test("ignores a measured case with no baseline entry", () => {
    const verdict = compareBenchmarkResults(
      [
        { name: "plain", iterations: 10, opsPerSecond: 100_000 },
        { name: "validated", iterations: 10, opsPerSecond: 50_000 },
        { name: "brand-new", iterations: 10, opsPerSecond: 1 },
      ],
      baseline,
      0.1,
    );

    expect(verdict.passed).toBe(true);
    expect(verdict.results).toHaveLength(2);
  });

  test("refuses a threshold outside 0 to 1", () => {
    expect(() => compareBenchmarkResults([], baseline, -0.1)).toThrow(
      "compareBenchmarkResults requires a threshold between 0 and 1.",
    );
    expect(() => compareBenchmarkResults([], baseline, 1.1)).toThrow(
      "compareBenchmarkResults requires a threshold between 0 and 1.",
    );
  });
});

describe("interleaved old-vs-new comparison", () => {
  test("compares every case with medians inside their ranges and a control case", async () => {
    const comparison = await runInterleavedComparison({
      rounds: 2,
      iterations: 10,
      warmup: 1,
    });

    expect(comparison.cases).toHaveLength(7);
    expect(comparison.rounds).toBe(2);
    expect(comparison.iterations).toBe(10);
    expect(comparison.bunVersion).toBe(Bun.version);
    for (const result of comparison.cases) {
      expect(result.old.samples).toHaveLength(2);
      expect(result.current.samples).toHaveLength(2);
      expect(result.old.min).toBeLessThanOrEqual(result.old.median);
      expect(result.old.median).toBeLessThanOrEqual(result.old.max);
      expect(result.current.min).toBeLessThanOrEqual(result.current.median);
      expect(result.current.median).toBeLessThanOrEqual(result.current.max);
      expect(result.ratio).toBeGreaterThan(0);
      expect(Number.isFinite(result.ratio)).toBe(true);
      expect(Object.isFrozen(result)).toBe(true);
    }
    expect(comparison.control.name).toBe("control (pure compute loop, identical code)");
    expect(comparison.control.old.samples).toHaveLength(2);
    expect(comparison.control.current.samples).toHaveLength(2);
    expect(Object.isFrozen(comparison)).toBe(true);
  });

  test("refuses zero rounds and zero iterations", async () => {
    expect(runInterleavedComparison({ rounds: 0 })).rejects.toThrow(
      "runInterleavedComparison requires at least one round.",
    );
    expect(runInterleavedComparison({ iterations: 0 })).rejects.toThrow(
      "runInterleavedComparison requires at least one iteration.",
    );
  });

  test("formats one compared case as a single line with both ranges", () => {
    const line = formatInterleavedResult({
      name: "GET /bench/plain (guard + JSON)",
      old: { median: 100_000, min: 90_000, max: 110_000, samples: [90_000, 110_000] },
      current: { median: 120_000, min: 115_000, max: 125_000, samples: [115_000, 125_000] },
      ratio: 1.2,
    });

    expect(line).toContain("GET /bench/plain (guard + JSON)");
    expect(line).toContain("100,000");
    expect(line).toContain("90,000–110,000");
    expect(line).toContain("120,000");
    expect(line).toContain("1.20x");
  });
});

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
