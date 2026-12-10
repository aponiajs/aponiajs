import { join } from "node:path";
import {
  compareBenchmarkResults,
  medianOf,
  runBenchmark,
  type BenchmarkGateVerdict,
  type BenchmarkResult,
} from "./benchmark.ts";

/**
 * The benchmark gate: runs the benchmark, takes the median of several
 * rounds, and fails when any case measures slower than the baseline in
 * `docs/reference/benchmarks.md` beyond the threshold.
 *
 * The baseline is the repo's own record, parsed from the document — never a
 * second hand-maintained list — so a baseline edit and a gate run cannot
 * disagree about what the numbers are. The comparison itself is the pure
 * `compareBenchmarkResults` in `scripts/benchmark.ts`; this file only runs
 * the benchmark, reads the baseline, and reports the verdict.
 *
 * The gate compares medians, not single runs: this machine's shared CPU
 * varies throughput several-fold between runs, and a gate that failed on
 * one slow round would be noise, not a regression. The threshold is 10% by
 * default, per the plan.
 */

export interface BenchmarkGateOptions {
  /** Full benchmark runs whose per-case medians are compared; 3 by default. */
  readonly rounds?: number;
  /** Measured iterations per case per round; 2,000 by default, as recorded. */
  readonly iterations?: number;
  /** The fraction below baseline that still passes; 0.10 by default. */
  readonly threshold?: number;
  /** The Markdown file holding the baseline table. */
  readonly baselinePath?: string;
  /** The benchmark run, injectable so the entry is testable without a full run. */
  readonly run?: (options: {
    readonly iterations: number;
    readonly warmup: number;
  }) => Promise<readonly BenchmarkResult[]>;
}

export interface BenchmarkGateReport {
  readonly verdict: BenchmarkGateVerdict;
  readonly rounds: number;
  readonly exitCode: number;
}

/**
 * Reads the baseline ops/s per case from the `## Baseline` table of a
 * Markdown file.
 *
 * Rows look like `` | `GET /bench/plain (guard + JSON)` | 175,374 | ``.
 * The section ends at the next `## ` heading. A file without the section,
 * or with a row the parser cannot read, fails loudly: a gate that silently
 * compared against an empty baseline would pass every regression.
 *
 * @param markdown - The document text to read the baseline from.
 * @returns Baseline ops/s per case name.
 */
export function parseBenchmarkBaseline(markdown: string): ReadonlyMap<string, number> {
  const lines = markdown.split("\n");
  const baselineIndex = lines.findIndex((line) => line.trim() === "## Baseline");
  if (baselineIndex === -1) {
    throw new Error("The baseline document has no '## Baseline' section.");
  }
  const baseline = new Map<string, number>();
  for (const line of lines.slice(baselineIndex + 1)) {
    if (line.startsWith("## ")) {
      break;
    }
    const match = /^\|\s*`([^`]+)`\s*\|\s*([\d,]+)\s*\|/.exec(line.trim());
    if (match === null) {
      continue;
    }
    const ops = Number((match[2] as string).replaceAll(",", ""));
    if (!Number.isSafeInteger(ops) || ops <= 0) {
      throw new Error(`The baseline row for '${match[1] as string}' has no valid ops/s.`);
    }
    baseline.set(match[1] as string, ops);
  }
  if (baseline.size === 0) {
    throw new Error("The '## Baseline' section holds no benchmark rows.");
  }
  return baseline;
}

export function formatGateVerdict(verdict: BenchmarkGateVerdict): string {
  const lines: string[] = [];
  for (const result of verdict.results) {
    lines.push(
      `${result.passed ? "PASS" : "FAIL"} ${result.name.padEnd(42)} ` +
        `baseline ${result.baseline.toLocaleString("en-US").padStart(9)} ` +
        `measured ${Math.round(result.measured).toLocaleString("en-US").padStart(9)} ` +
        `(${(result.ratio * 100).toFixed(1)}%)`,
    );
  }
  for (const name of verdict.missing) {
    lines.push(`FAIL ${name.padEnd(42)} baseline present but never measured`);
  }
  lines.push(
    verdict.passed
      ? `benchmark gate passed: no case slower than baseline by more than ${(verdict.threshold * 100).toFixed(0)}%`
      : `benchmark gate failed: a case measured slower than baseline by more than ${(verdict.threshold * 100).toFixed(0)}%`,
  );
  return lines.join("\n");
}

export interface BenchmarkGateEntryOptions {
  readonly rounds: number;
  readonly iterations: number;
  readonly threshold: number;
  readonly baselinePath: string;
}

export function parseBenchmarkGateArguments(argv: readonly string[]): BenchmarkGateEntryOptions {
  let rounds = 3;
  let iterations = 2_000;
  let threshold = 0.1;
  let baselinePath = join(import.meta.dir, "..", "docs", "reference", "benchmarks.md");
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index] as string;
    const takeValue = (flag: string): string => {
      const inline = argument.slice(`${flag}=`.length);
      if (inline !== "") {
        return inline;
      }
      const next = argv[index + 1];
      if (next === undefined) {
        throw new Error(`Missing value for ${flag}.`);
      }
      index++;
      return next;
    };
    if (argument === "--rounds" || argument.startsWith("--rounds=")) {
      rounds = Number(takeValue("--rounds"));
      if (!Number.isSafeInteger(rounds) || rounds < 1) {
        throw new Error(`Invalid --rounds value: ${argument}.`);
      }
    } else if (argument === "--iterations" || argument.startsWith("--iterations=")) {
      iterations = Number(takeValue("--iterations"));
      if (!Number.isSafeInteger(iterations) || iterations < 1) {
        throw new Error(`Invalid --iterations value: ${argument}.`);
      }
    } else if (argument === "--threshold" || argument.startsWith("--threshold=")) {
      threshold = Number(takeValue("--threshold"));
      if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
        throw new Error(`Invalid --threshold value: ${argument}.`);
      }
    } else if (argument === "--baseline-file" || argument.startsWith("--baseline-file=")) {
      baselinePath = takeValue("--baseline-file");
    } else {
      throw new Error(`Unknown benchmark-gate argument: ${argument}.`);
    }
  }
  return Object.freeze({ rounds, iterations, threshold, baselinePath });
}

/**
 * Runs the gate: several benchmark rounds, per-case medians, baseline
 * comparison, and the verdict.
 *
 * @param options - Rounds, iterations, threshold, baseline file, and the run.
 * @returns The verdict, the round count, and the process exit code (0 or 1).
 */
export async function runBenchmarkGate(
  options: BenchmarkGateOptions = {},
): Promise<BenchmarkGateReport> {
  const rounds = options.rounds ?? 3;
  const iterations = options.iterations ?? 2_000;
  const threshold = options.threshold ?? 0.1;
  const baselinePath =
    options.baselinePath ?? join(import.meta.dir, "..", "docs", "reference", "benchmarks.md");
  const run = options.run ?? runBenchmark;
  if (rounds < 1) {
    throw new Error("runBenchmarkGate requires at least one round.");
  }

  const baseline = parseBenchmarkBaseline(await Bun.file(baselinePath).text());
  const samples = new Map<string, number[]>();
  for (let round = 0; round < rounds; round++) {
    for (const result of await run({ iterations, warmup: 100 })) {
      const collected = samples.get(result.name);
      if (collected === undefined) {
        samples.set(result.name, [result.opsPerSecond]);
      } else {
        collected.push(result.opsPerSecond);
      }
    }
  }
  const medians = [...samples.entries()].map((entry) =>
    Object.freeze({
      name: entry[0],
      iterations,
      opsPerSecond: medianOf(entry[1]),
    }),
  );
  const verdict = compareBenchmarkResults(medians, baseline, threshold);
  return Object.freeze({
    verdict,
    rounds,
    exitCode: verdict.passed ? 0 : 1,
  });
}

/**
 * The `bun run scripts/benchmark-gate.ts` entry: runs the gate, prints the
 * per-case table, and returns the process exit code.
 */
export async function runBenchmarkGateEntry(argv: readonly string[]): Promise<number> {
  const options = parseBenchmarkGateArguments(argv);
  const report = await runBenchmarkGate({
    rounds: options.rounds,
    iterations: options.iterations,
    threshold: options.threshold,
    baselinePath: options.baselinePath,
  });
  console.log(`benchmark gate: ${report.rounds} rounds, ${options.iterations} iterations per case`);
  console.log(formatGateVerdict(report.verdict));
  return report.exitCode;
}

if (import.meta.main) {
  process.exitCode = await runBenchmarkGateEntry(process.argv.slice(2));
}
