import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "bun:test";
import { parseBenchmarkBaseline } from "./benchmark-gate.ts";
import {
  appendColdStartRecording,
  parseRecordBaselineArguments,
  recordBaseline,
  renderBaselineSection,
  renderColdStartRecording,
  replaceSection,
  runRecordBaselineEntry,
} from "./record-baseline.ts";
import type { BenchmarkResult } from "./benchmark.ts";
import type { ColdStartModeResult } from "./cold-start.ts";

const repositoryRoot = resolve(import.meta.dir, "..");

const machine = Object.freeze({
  bunVersion: "1.4.5",
  platform: "linux",
  arch: "x64",
  cpu: "Test CPU",
  cpuCount: 4,
});

function benchmarkResults(): readonly BenchmarkResult[] {
  return Object.freeze([
    Object.freeze({ name: "container.get (singleton)", iterations: 2_000, opsPerSecond: 700_000 }),
    Object.freeze({
      name: "GET /bench/plain (guard + JSON)",
      iterations: 2_000,
      opsPerSecond: 170_000,
    }),
  ]);
}

function coldStartResults(): readonly ColdStartModeResult[] {
  const summary = (median: number) =>
    Object.freeze({ median, min: median - 10, max: median + 10, samples: Object.freeze([median]) });
  return Object.freeze([
    Object.freeze({
      platform: "elysia" as const,
      mode: "decorated" as const,
      boot: summary(260.1),
      firstResponse: summary(275.4),
    }),
    Object.freeze({
      platform: "hono" as const,
      mode: "single-pass" as const,
      boot: summary(255.0),
      firstResponse: summary(270.2),
    }),
  ]);
}

const context = Object.freeze({
  date: "2026-12-10",
  runnerClass: "ubuntu-latest",
  machine,
  workspaceVersion: "1.0.3",
  iterations: 2_000,
  rounds: 3,
});

test("parses record-baseline arguments with dry-run defaults", () => {
  const options = parseRecordBaselineArguments([]);
  expect(options.rounds).toBe(3);
  expect(options.iterations).toBe(2_000);
  expect(options.coldStartRounds).toBe(5);
  expect(options.runnerClass).toBeUndefined();
  expect(options.write).toBe(false);
  expect(options.baselinePath).toBe(join(repositoryRoot, "docs", "reference", "benchmarks.md"));
});

test("parses --write, --runner-class, and the numeric flags", () => {
  const options = parseRecordBaselineArguments([
    "--write",
    "--runner-class",
    "ubuntu-latest",
    "--rounds=2",
    "--iterations",
    "500",
    "--cold-start-rounds",
    "2",
    "--baseline-file",
    "/tmp/baseline.md",
  ]);
  expect(options.write).toBe(true);
  expect(options.runnerClass).toBe("ubuntu-latest");
  expect(options.rounds).toBe(2);
  expect(options.iterations).toBe(500);
  expect(options.coldStartRounds).toBe(2);
  expect(options.baselinePath).toBe("/tmp/baseline.md");
});

test("rejects an unknown argument, a bad round count, and a blank runner class", () => {
  expect(() => parseRecordBaselineArguments(["--nope"])).toThrow(
    "Unknown record-baseline argument",
  );
  expect(() => parseRecordBaselineArguments(["--rounds", "0"])).toThrow("Invalid --rounds value");
  expect(() => parseRecordBaselineArguments(["--runner-class", "  "])).toThrow(
    "Invalid --runner-class value",
  );
});

test("rejects a flag with no value and bad iteration counts, and accepts --dry-run", () => {
  expect(() => parseRecordBaselineArguments(["--rounds"])).toThrow("Missing value for --rounds.");
  expect(() => parseRecordBaselineArguments(["--iterations", "0"])).toThrow(
    "Invalid --iterations value",
  );
  expect(() => parseRecordBaselineArguments(["--cold-start-rounds", "0"])).toThrow(
    "Invalid --cold-start-rounds value",
  );
  expect(parseRecordBaselineArguments(["--write", "--dry-run"]).write).toBe(false);
});

test("renders a baseline section the gate parses back", () => {
  const section = renderBaselineSection(benchmarkResults(), context);
  expect(section).toContain("## Baseline");
  expect(section).toContain("Recorded 2026-12-10 on the CI runner class `ubuntu-latest`");
  expect(section).toContain("Bun 1.4.5 on linux/x64, Test CPU (4 CPUs)");
  expect(section).toContain("workspace version 1.0.3");
  const parsed = parseBenchmarkBaseline(`${section}\n\n## Next\n`);
  expect(parsed.get("container.get (singleton)")).toBe(700_000);
  expect(parsed.get("GET /bench/plain (guard + JSON)")).toBe(170_000);
});

test("replaces only the named section and refuses a missing one", () => {
  const document = [
    "# Title",
    "",
    "## Baseline",
    "",
    "old table",
    "",
    "## How to run it",
    "",
    "kept",
    "",
  ].join("\n");
  const replaced = replaceSection(document, "Baseline", "## Baseline\n\nnew table");
  expect(replaced).toContain("new table");
  expect(replaced).not.toContain("old table");
  expect(replaced).toContain("## How to run it");
  expect(replaced).toContain("kept");
  expect(() => replaceSection(document, "Missing", "x")).toThrow("has no '## Missing' section");
});

test("renders a cold-start recording with medians and ranges", () => {
  const recording = renderColdStartRecording(coldStartResults(), {
    date: "2026-12-10",
    runnerClass: "ubuntu-latest",
    machine,
    rounds: 5,
  });
  expect(recording).toContain("### Recorded 2026-12-10 on `ubuntu-latest`");
  expect(recording).toContain("| elysia decorated | 260.1 | 250.1–270.1 | 275.4 |");
  expect(recording).toContain("| hono single-pass | 255.0 | 245.0–265.0 | 270.2 |");
});

test("appends a cold-start recording after the earlier ones, keeping them", () => {
  const document = [
    "# Benchmarks",
    "",
    "## Cold-start baseline (Wave 3, 2026-12-10)",
    "",
    "old recording",
    "",
    "## Next section",
    "",
    "after",
    "",
  ].join("\n");
  const appended = appendColdStartRecording(document, "### Recorded 2026-12-10 on `ubuntu-latest`");
  expect(appended).toContain("old recording");
  expect(appended.indexOf("old recording")).toBeLessThan(
    appended.indexOf("### Recorded 2026-12-10"),
  );
  expect(appended.indexOf("### Recorded 2026-12-10")).toBeLessThan(
    appended.indexOf("## Next section"),
  );
  expect(() => appendColdStartRecording("# Title\n", "x")).toThrow(
    "has no '## Cold-start baseline'",
  );
});

test("a dry run renders both sections without writing the file", async () => {
  const root = await mkdtemp(join(tmpdir(), "aponia-record-baseline-"));
  try {
    const baselinePath = join(root, "benchmarks.md");
    await Bun.write(
      baselinePath,
      [
        "# Benchmarks",
        "",
        "## Baseline",
        "",
        "old",
        "",
        "## Cold-start baseline",
        "",
        "old",
        "",
      ].join("\n"),
    );
    const report = await recordBaseline({
      baselinePath,
      runnerClass: "ubuntu-latest",
      machine,
      date: "2026-12-10",
      workspaceVersion: "1.0.3",
      run: async () => benchmarkResults(),
      measure: async () => ({ machine, rounds: 5, results: coldStartResults() }),
    });
    expect(report.wrote).toBe(false);
    expect(report.runnerClass).toBe("ubuntu-latest");
    expect(report.markdown).toContain("## Baseline");
    expect(report.markdown).toContain("700,000");
    expect(report.markdown).toContain("### Recorded 2026-12-10 on `ubuntu-latest`");
    expect(await Bun.file(baselinePath).text()).toContain("old");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a write stores the new sections and refuses a write with no runner class", async () => {
  const root = await mkdtemp(join(tmpdir(), "aponia-record-baseline-"));
  try {
    const baselinePath = join(root, "benchmarks.md");
    await Bun.write(
      baselinePath,
      [
        "# Benchmarks",
        "",
        "## Baseline",
        "",
        "old",
        "",
        "## Cold-start baseline",
        "",
        "old",
        "",
      ].join("\n"),
    );
    try {
      await recordBaseline({
        baselinePath,
        write: true,
        machine,
        run: async () => benchmarkResults(),
        measure: async () => ({ machine, rounds: 5, results: coldStartResults() }),
      });
      throw new Error("Expected recordBaseline to refuse a write with no runner class.");
    } catch (error) {
      expect((error as Error).message).toContain("--write requires --runner-class");
    }
    expect(await Bun.file(baselinePath).text()).toContain("old");

    const report = await recordBaseline({
      baselinePath,
      runnerClass: "ubuntu-latest",
      write: true,
      machine,
      date: "2026-12-10",
      workspaceVersion: "1.0.3",
      run: async () => benchmarkResults(),
      measure: async () => ({ machine, rounds: 5, results: coldStartResults() }),
    });
    expect(report.wrote).toBe(true);
    const written = await Bun.file(baselinePath).text();
    expect(written).toBe(report.markdown);
    const parsed = parseBenchmarkBaseline(written);
    expect(parsed.get("container.get (singleton)")).toBe(700_000);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the entry dry-runs a tiny real recording and exits zero", async () => {
  const root = await mkdtemp(join(tmpdir(), "aponia-record-baseline-"));
  try {
    const baselinePath = join(root, "benchmarks.md");
    await Bun.write(
      baselinePath,
      await Bun.file(join(repositoryRoot, "docs", "reference", "benchmarks.md")).text(),
    );
    const child = Bun.spawn(
      [
        "bun",
        join(repositoryRoot, "scripts", "record-baseline.ts"),
        "--baseline-file",
        baselinePath,
        "--runner-class",
        "ubuntu-latest",
        "--rounds",
        "1",
        "--iterations",
        "10",
        "--cold-start-rounds",
        "1",
      ],
      { cwd: repositoryRoot, stdout: "pipe", stderr: "pipe" },
    );
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    expect(`${stdout}\n${stderr}`).toContain("baseline dry run for runner class `ubuntu-latest`");
    expect(exitCode).toBe(0);
    // A dry run writes nothing: the committed baseline is still the old one.
    expect(await Bun.file(baselinePath).text()).toContain("maintainer's workstation");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

test("the entry function dry-runs in-process and returns zero", async () => {
  const root = await mkdtemp(join(tmpdir(), "aponia-record-baseline-"));
  try {
    const baselinePath = join(root, "benchmarks.md");
    await Bun.write(
      baselinePath,
      await Bun.file(join(repositoryRoot, "docs", "reference", "benchmarks.md")).text(),
    );
    const exitCode = await runRecordBaselineEntry([
      "--baseline-file",
      baselinePath,
      "--runner-class",
      "ubuntu-latest",
      "--rounds",
      "1",
      "--iterations",
      "10",
      "--cold-start-rounds",
      "1",
    ]);
    expect(exitCode).toBe(0);
    expect(await Bun.file(baselinePath).text()).toContain("maintainer's workstation");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
