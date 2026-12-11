import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  formatGateVerdict,
  parseBenchmarkBaseline,
  parseBenchmarkGateArguments,
  runBenchmarkGate,
  runBenchmarkGateEntry,
  type BenchmarkGateOptions,
} from "./benchmark-gate.ts";
import type { BenchmarkResult } from "./benchmark.ts";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "aponia-benchmark-gate-"));
  temporaryDirectories.push(directory);
  return directory;
}

function results(ops: Readonly<Record<string, number>>): readonly BenchmarkResult[] {
  return Object.entries(ops).map(([name, opsPerSecond]) =>
    Object.freeze({ name, iterations: 10, opsPerSecond }),
  );
}

const baselineMarkdown = [
  "# Benchmarks",
  "",
  "## Baseline",
  "",
  "| Case | ops/s |",
  "| --- | --- |",
  "| `container.get (singleton)` | 737,648 |",
  "| `GET /bench/plain (guard + JSON)` | 175,374 |",
  "",
  "## How to run it",
  "",
  "| `container.get (singleton)` | 1 |",
  "",
].join("\n");

describe("parseBenchmarkBaseline", () => {
  test("reads the baseline table from the document", () => {
    const baseline = parseBenchmarkBaseline(baselineMarkdown);

    expect(baseline.size).toBe(2);
    expect(baseline.get("container.get (singleton)")).toBe(737_648);
    expect(baseline.get("GET /bench/plain (guard + JSON)")).toBe(175_374);
  });

  test("reads the real baseline document with all ten cases", async () => {
    const markdown = await Bun.file(
      join(import.meta.dir, "..", "docs", "reference", "benchmarks.md"),
    ).text();
    const baseline = parseBenchmarkBaseline(markdown);

    expect(baseline.size).toBe(10);
    expect(baseline.get("container.get (singleton)")).toBe(737_648);
    expect(baseline.get("GET /bench/plain over HTTP (H3)")).toBe(14_626);
  });

  test("refuses a document without a baseline section", () => {
    expect(() => parseBenchmarkBaseline("# Benchmarks\n")).toThrow(
      "The baseline document has no '## Baseline' section.",
    );
  });

  test("refuses a baseline section with no rows", () => {
    expect(() => parseBenchmarkBaseline("## Baseline\n\nNo rows here.\n")).toThrow(
      "The '## Baseline' section holds no benchmark rows.",
    );
  });

  test("refuses a baseline row with no valid ops/s", () => {
    expect(() => parseBenchmarkBaseline("## Baseline\n\n| `plain` | 0 |\n")).toThrow(
      "The baseline row for 'plain' has no valid ops/s.",
    );
  });
});

describe("runBenchmarkGate", () => {
  const baselinePath = join(import.meta.dir, "..", "docs", "reference", "benchmarks.md");

  test("passes when the injected run matches the baseline", async () => {
    const report = await runBenchmarkGate({
      rounds: 2,
      baselinePath,
      run: async () =>
        results({
          "container.get (singleton)": 800_000,
          "GET /bench/plain (guard + JSON)": 180_000,
          "POST /bench/validated (body schema)": 40_000,
          "POST /bench/piped (application pipe)": 130_000,
          "GET /bench/denied (guard rejects)": 240_000,
          "GET /bench/boom (handler throws)": 80_000,
          "GET /bench/intercepted (interceptor)": 45_000,
          "GET /bench/plain over HTTP (Elysia)": 17_000,
          "GET /bench/plain over HTTP (Hono)": 15_000,
          "GET /bench/plain over HTTP (H3)": 15_000,
        }),
    });

    expect(report.exitCode).toBe(0);
    expect(report.verdict.passed).toBe(true);
    expect(report.rounds).toBe(2);
    expect(report.verdict.results).toHaveLength(10);
    expect(Object.isFrozen(report)).toBe(true);
  });

  test("fails when the injected run measures half the baseline", async () => {
    const report = await runBenchmarkGate({
      rounds: 1,
      baselinePath,
      run: async () =>
        results({
          "container.get (singleton)": 800_000,
          "GET /bench/plain (guard + JSON)": 180_000,
          "POST /bench/validated (body schema)": 40_000,
          "POST /bench/piped (application pipe)": 130_000,
          "GET /bench/denied (guard rejects)": 240_000,
          "GET /bench/boom (handler throws)": 80_000,
          "GET /bench/intercepted (interceptor)": 45_000,
          "GET /bench/plain over HTTP (Elysia)": 17_000,
          "GET /bench/plain over HTTP (Hono)": 15_000,
          "GET /bench/plain over HTTP (H3)": 7_000,
        }),
    });

    expect(report.exitCode).toBe(1);
    expect(report.verdict.passed).toBe(false);
    expect(
      report.verdict.results.find((result) => result.name === "GET /bench/plain over HTTP (H3)")
        ?.passed,
    ).toBe(false);
  });

  test("fails when the injected run never measures a baseline case", async () => {
    const report = await runBenchmarkGate({
      rounds: 1,
      baselinePath,
      run: async () => results({ "container.get (singleton)": 800_000 }),
    });

    expect(report.exitCode).toBe(1);
    expect(report.verdict.missing).toHaveLength(9);
  });

  test("takes the median across rounds", async () => {
    const rounds = [
      results({ plain: 100_000 }),
      results({ plain: 50_000 }),
      results({ plain: 100_000 }),
    ];
    let call = 0;
    const options: BenchmarkGateOptions = {
      rounds: 3,
      baselinePath: await writeBaseline({ plain: 100_000 }),
      run: async () => rounds[call++] as readonly BenchmarkResult[],
    };
    const report = await runBenchmarkGate(options);

    expect(report.verdict.passed).toBe(true);
    expect(report.verdict.results[0]?.measured).toBe(100_000);
  });

  test("refuses zero rounds", async () => {
    expect(runBenchmarkGate({ rounds: 0 })).rejects.toThrow(
      "runBenchmarkGate requires at least one round.",
    );
  });

  async function writeBaseline(ops: Readonly<Record<string, number>>): Promise<string> {
    const directory = await temporaryDirectory();
    const path = join(directory, "benchmarks.md");
    const rows = Object.entries(ops)
      .map(([name, value]) => `| \`${name}\` | ${value.toLocaleString("en-US")} |`)
      .join("\n");
    await writeFile(path, `## Baseline\n\n${rows}\n`);
    return path;
  }
});

describe("formatGateVerdict", () => {
  test("prints one line per case plus the outcome", () => {
    const text = formatGateVerdict({
      passed: false,
      threshold: 0.1,
      results: [
        {
          name: "plain",
          baseline: 100_000,
          measured: 80_000,
          ratio: 0.8,
          passed: false,
        },
      ],
      missing: ["validated"],
    });

    expect(text).toContain("FAIL plain");
    expect(text).toContain("100,000");
    expect(text).toContain("80,000");
    expect(text).toContain("(80.0%)");
    expect(text).toContain("FAIL validated");
    expect(text).toContain("benchmark gate failed");
  });
});

describe("benchmark-gate entry", () => {
  test("parses rounds, iterations, threshold, and the baseline file", () => {
    const parsed = parseBenchmarkGateArguments([
      "--rounds=2",
      "--iterations=500",
      "--threshold=0.2",
      "--baseline-file=docs/reference/benchmarks.md",
    ]);

    expect(parsed).toEqual({
      rounds: 2,
      iterations: 500,
      threshold: 0.2,
      baselinePath: "docs/reference/benchmarks.md",
    });
    expect(parseBenchmarkGateArguments(["--rounds", "2", "--threshold", "0.2"])).toEqual({
      rounds: 2,
      iterations: 2_000,
      threshold: 0.2,
      baselinePath: join(import.meta.dir, "..", "docs", "reference", "benchmarks.md"),
    });
    expect(() => parseBenchmarkGateArguments(["--rounds"])).toThrow("Missing value for --rounds.");
    expect(() => parseBenchmarkGateArguments(["--rounds=0"])).toThrow(
      "Invalid --rounds value: --rounds=0.",
    );
    expect(() => parseBenchmarkGateArguments(["--iterations=0"])).toThrow(
      "Invalid --iterations value: --iterations=0.",
    );
    expect(() => parseBenchmarkGateArguments(["--threshold=2"])).toThrow(
      "Invalid --threshold value: --threshold=2.",
    );
    expect(() => parseBenchmarkGateArguments(["--bogus"])).toThrow(
      "Unknown benchmark-gate argument: --bogus.",
    );
  });

  test("passes a tiny real run against a matching baseline file", async () => {
    const directory = await temporaryDirectory();
    const baselinePath = join(directory, "benchmarks.md");
    await writeFile(
      baselinePath,
      "## Baseline\n\n| `container.get (singleton)` | 1 |\n| `GET /bench/plain (guard + JSON)` | 1 |\n| `POST /bench/validated (body schema)` | 1 |\n| `POST /bench/piped (application pipe)` | 1 |\n| `GET /bench/denied (guard rejects)` | 1 |\n| `GET /bench/boom (handler throws)` | 1 |\n| `GET /bench/intercepted (interceptor)` | 1 |\n| `GET /bench/plain over HTTP (Elysia)` | 1 |\n| `GET /bench/plain over HTTP (Hono)` | 1 |\n| `GET /bench/plain over HTTP (H3)` | 1 |\n",
    );

    const exitCode = await runBenchmarkGateEntry([
      "--rounds=1",
      "--iterations=3",
      `--baseline-file=${baselinePath}`,
    ]);

    expect(exitCode).toBe(0);
  });

  test("fails a tiny real run against an inflated baseline file", async () => {
    const directory = await temporaryDirectory();
    const baselinePath = join(directory, "benchmarks.md");
    await writeFile(
      baselinePath,
      "## Baseline\n\n| `container.get (singleton)` | 999999999 |\n| `GET /bench/plain (guard + JSON)` | 1 |\n| `POST /bench/validated (body schema)` | 1 |\n| `POST /bench/piped (application pipe)` | 1 |\n| `GET /bench/denied (guard rejects)` | 1 |\n| `GET /bench/boom (handler throws)` | 1 |\n| `GET /bench/intercepted (interceptor)` | 1 |\n| `GET /bench/plain over HTTP (Elysia)` | 1 |\n| `GET /bench/plain over HTTP (Hono)` | 1 |\n| `GET /bench/plain over HTTP (H3)` | 1 |\n",
    );

    const exitCode = await runBenchmarkGateEntry([
      "--rounds=1",
      "--iterations=3",
      `--baseline-file=${baselinePath}`,
    ]);

    expect(exitCode).toBe(1);
  });
});
