import { join } from "node:path";
import {
  describeMachine,
  formatMachine,
  measureColdStart,
  type ColdStartMeasurement,
  type ColdStartModeResult,
  type MachineDescription,
} from "./cold-start.ts";
import { medianOf, runBenchmark, type BenchmarkResult } from "./benchmark.ts";

/**
 * Re-records the benchmark and cold-start baselines in
 * `docs/reference/benchmarks.md` on the machine that runs it.
 *
 * The benchmark gate (`scripts/benchmark-gate.ts`) is local-only
 * tooling: it compares a run on this machine against the `## Baseline`
 * table in that page, and the table the repo ships was recorded on the
 * maintainer's workstation — a different machine from the one running
 * the gate. A gate that compares across machines can pass vacuously on
 * a fast machine and fail spuriously on a slow one, so the gate's
 * verdict is not a regression signal until the baseline is re-recorded
 * on the machine the gate runs on. This script is that procedure:
 * it runs the benchmark and the cold-start harness on the current
 * machine, rewrites the `## Baseline` section with the new numbers
 * stamped with the machine, the date, and the runner class, and appends
 * a dated cold-start recording under `## Cold-start baseline`, keeping
 * the earlier recordings as history.
 *
 * The script never claims an improvement: the numbers are a regression
 * baseline for the machine they were recorded on, not a performance
 * claim, and a re-record on a different machine class is a different
 * baseline, not a faster or slower framework. `--write` requires
 * `--runner-class`, so a recording can never be stamped with a runner
 * class nobody stated; without `--write` the script is a dry run that
 * prints what it would write.
 */

export interface RecordBaselineOptions {
  /** Full benchmark runs whose per-case medians are recorded; 3 by default. */
  readonly rounds?: number;
  /** Measured iterations per case per round; 2,000 by default, as recorded. */
  readonly iterations?: number;
  /** Cold-start spawns per platform and mode; 5 by default. */
  readonly coldStartRounds?: number;
  /** The Markdown file holding the baseline; `docs/reference/benchmarks.md` by default. */
  readonly baselinePath?: string;
  /** The runner class the recording is for, such as `ubuntu-latest`. Required with `write`. */
  readonly runnerClass?: string;
  /** Writes the new sections into the file; without it the run is a dry run. */
  readonly write?: boolean;
  /** The benchmark run, injectable so the entry is testable without a full run. */
  readonly run?: (options: {
    readonly iterations: number;
    readonly warmup: number;
  }) => Promise<readonly BenchmarkResult[]>;
  /** The cold-start measurement, injectable so the entry is testable without spawning. */
  readonly measure?: (options: { readonly rounds: number }) => Promise<ColdStartMeasurement>;
  /** The recording date (`YYYY-MM-DD`); today by default, injectable for tests. */
  readonly date?: string;
  /** The machine the run was recorded on; described from this machine by default. */
  readonly machine?: MachineDescription;
  /** The workspace version stamped into the recording; read from the root manifest by default. */
  readonly workspaceVersion?: string;
}

export interface RecordBaselineReport {
  /** The document with the new sections, whether or not it was written. */
  readonly markdown: string;
  /** Whether the file was written. */
  readonly wrote: boolean;
  /** The runner class the recording is stamped with. */
  readonly runnerClass: string;
}

export interface RecordBaselineEntryOptions {
  readonly rounds: number;
  readonly iterations: number;
  readonly coldStartRounds: number;
  readonly baselinePath: string;
  readonly runnerClass: string | undefined;
  readonly write: boolean;
}

/**
 * Renders the `## Baseline` section for one recording.
 *
 * The table rows keep the gate's shape — `` | `case` | ops/s | `` — so
 * `parseBenchmarkBaseline` reads exactly what this writes.
 */
export function renderBaselineSection(
  medians: readonly BenchmarkResult[],
  context: {
    readonly date: string;
    readonly runnerClass: string;
    readonly machine: MachineDescription;
    readonly workspaceVersion: string;
    readonly iterations: number;
    readonly rounds: number;
  },
): string {
  const lines = [
    "## Baseline",
    "",
    `Recorded ${context.date} on the CI runner class \`${context.runnerClass}\` with ${formatMachine(context.machine)}, workspace version ${context.workspaceVersion}, ${context.iterations.toLocaleString("en-US")} iterations per case, median of ${context.rounds} rounds. These numbers are a baseline for regression comparison, not a performance claim: re-run the benchmark on the machine you compare against.`,
    "",
    "| Case                                   | ops/s   |",
    "| -------------------------------------- | ------- |",
  ];
  for (const result of medians) {
    lines.push(
      `| \`${result.name}\` | ${Math.round(result.opsPerSecond).toLocaleString("en-US")} |`,
    );
  }
  lines.push(
    "",
    "Read the numbers relatively. The denial case is faster than the plain case because the guard short-circuits before the handler runs; the interceptor case is slower than the plain case because both interceptor halves run around the handler; the over-HTTP cases are an order of magnitude slower than the in-process cases because they cross a socket and a real HTTP client.",
  );
  return lines.join("\n");
}

/**
 * Replaces one `## ` section — from its heading line to the next `## `
 * heading or the end of the document — with the replacement text.
 *
 * A document without the section fails loudly: a re-record that silently
 * appended a second baseline would leave the gate reading the old one.
 */
export function replaceSection(markdown: string, heading: string, replacement: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start === -1) {
    throw new Error(`The document has no '## ${heading}' section.`);
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if ((lines[index] as string).startsWith("## ")) {
      end = index;
      break;
    }
  }
  return [...lines.slice(0, start), replacement, ...lines.slice(end)].join("\n");
}

/** Renders one dated cold-start recording as a `### ` subsection. */
export function renderColdStartRecording(
  results: readonly ColdStartModeResult[],
  context: {
    readonly date: string;
    readonly runnerClass: string;
    readonly machine: MachineDescription;
    readonly rounds: number;
  },
): string {
  const lines = [
    `### Recorded ${context.date} on \`${context.runnerClass}\``,
    "",
    `Machine: ${formatMachine(context.machine)}. ${context.rounds} spawns per platform and mode; the table reports medians with the full min–max range. First-response medians track boot within ~20 ms on this module, so the boot numbers carry the signal.`,
    "",
    "| Platform and mode | Boot median (ms) | Boot range (ms) | First-response median (ms) |",
    "| ----------------- | ---------------: | --------------: | -------------------------: |",
  ];
  for (const result of results) {
    const label = `${result.platform} ${result.mode}`;
    lines.push(
      `| ${label} | ${result.boot.median.toFixed(1)} | ${result.boot.min.toFixed(1)}–${result.boot.max.toFixed(1)} | ${result.firstResponse.median.toFixed(1)} |`,
    );
  }
  return lines.join("\n");
}

/**
 * Appends a cold-start recording to the end of the `## Cold-start baseline`
 * section, keeping the earlier recordings as history.
 */
export function appendColdStartRecording(markdown: string, recording: string): string {
  const lines = markdown.split("\n");
  const heading = "## Cold-start baseline";
  const start = lines.findIndex((line) => line.trim().startsWith(heading));
  if (start === -1) {
    throw new Error(`The document has no '${heading}' section.`);
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if ((lines[index] as string).startsWith("## ")) {
      end = index;
      break;
    }
  }
  const section = lines.slice(start, end);
  while (section.length > 0 && section[section.length - 1]?.trim() === "") {
    section.pop();
  }
  return [...lines.slice(0, start), ...section, "", recording, "", ...lines.slice(end)].join("\n");
}

export function parseRecordBaselineArguments(argv: readonly string[]): RecordBaselineEntryOptions {
  let rounds = 3;
  let iterations = 2_000;
  let coldStartRounds = 5;
  let baselinePath = join(import.meta.dir, "..", "docs", "reference", "benchmarks.md");
  let runnerClass: string | undefined;
  let write = false;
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
    if (argument === "--write") {
      write = true;
    } else if (argument === "--dry-run") {
      write = false;
    } else if (argument === "--rounds" || argument.startsWith("--rounds=")) {
      rounds = Number(takeValue("--rounds"));
      if (!Number.isSafeInteger(rounds) || rounds < 1) {
        throw new Error(`Invalid --rounds value: ${argument}.`);
      }
    } else if (argument === "--iterations" || argument.startsWith("--iterations=")) {
      iterations = Number(takeValue("--iterations"));
      if (!Number.isSafeInteger(iterations) || iterations < 1) {
        throw new Error(`Invalid --iterations value: ${argument}.`);
      }
    } else if (argument === "--cold-start-rounds" || argument.startsWith("--cold-start-rounds=")) {
      coldStartRounds = Number(takeValue("--cold-start-rounds"));
      if (!Number.isSafeInteger(coldStartRounds) || coldStartRounds < 1) {
        throw new Error(`Invalid --cold-start-rounds value: ${argument}.`);
      }
    } else if (argument === "--baseline-file" || argument.startsWith("--baseline-file=")) {
      baselinePath = takeValue("--baseline-file");
    } else if (argument === "--runner-class" || argument.startsWith("--runner-class=")) {
      runnerClass = takeValue("--runner-class");
      if (runnerClass.trim() === "") {
        throw new Error("Invalid --runner-class value: it must not be blank.");
      }
    } else {
      throw new Error(`Unknown record-baseline argument: ${argument}.`);
    }
  }
  return Object.freeze({ rounds, iterations, coldStartRounds, baselinePath, runnerClass, write });
}

/**
 * Runs the benchmark and the cold-start harness, renders the new sections,
 * and writes them into the baseline document when `write` is set.
 *
 * A write without a runner class fails before anything runs: a recording
 * stamped with no runner class would let the gate's verdict be read as a
 * release signal on a machine the baseline was never recorded on.
 */
export async function recordBaseline(
  options: RecordBaselineOptions = {},
): Promise<RecordBaselineReport> {
  const rounds = options.rounds ?? 3;
  const iterations = options.iterations ?? 2_000;
  const coldStartRounds = options.coldStartRounds ?? 5;
  const baselinePath =
    options.baselinePath ?? join(import.meta.dir, "..", "docs", "reference", "benchmarks.md");
  const runnerClass = options.runnerClass;
  const write = options.write ?? false;
  if (write && (runnerClass === undefined || runnerClass.trim() === "")) {
    throw new Error(
      "--write requires --runner-class: a recording must name the runner class it was recorded on.",
    );
  }
  const run = options.run ?? runBenchmark;
  const measure = options.measure ?? measureColdStart;
  const machine = options.machine ?? describeMachine();
  const date = options.date ?? new Date().toISOString().slice(0, 10);
  const workspaceVersion =
    options.workspaceVersion ??
    ((await Bun.file(join(import.meta.dir, "..", "package.json")).json()) as { version: string })
      .version;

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
  const coldStart = await measure({ rounds: coldStartRounds });

  const markdown = await Bun.file(baselinePath).text();
  const stamped = renderBaselineSection(medians, {
    date,
    runnerClass: runnerClass ?? "not stated",
    machine,
    workspaceVersion,
    iterations,
    rounds,
  });
  const recorded = replaceSection(markdown, "Baseline", stamped);
  const recording = renderColdStartRecording(coldStart.results, {
    date,
    runnerClass: runnerClass ?? "not stated",
    machine,
    rounds: coldStartRounds,
  });
  const updated = appendColdStartRecording(recorded, recording);
  if (write) {
    await Bun.write(baselinePath, updated);
  }
  return Object.freeze({
    markdown: updated,
    wrote: write,
    runnerClass: runnerClass ?? "not stated",
  });
}

/**
 * The `bun run scripts/record-baseline.ts` entry: records the baseline and
 * prints what it did. Returns the process exit code.
 */
export async function runRecordBaselineEntry(argv: readonly string[]): Promise<number> {
  const options = parseRecordBaselineArguments(argv);
  const report = await recordBaseline({
    rounds: options.rounds,
    iterations: options.iterations,
    coldStartRounds: options.coldStartRounds,
    baselinePath: options.baselinePath,
    runnerClass: options.runnerClass,
    write: options.write,
  });
  console.log(
    report.wrote
      ? `baseline recorded for runner class \`${report.runnerClass}\` in ${options.baselinePath}`
      : `baseline dry run for runner class \`${report.runnerClass}\` (pass --write to record it)`,
  );
  return 0;
}

if (import.meta.main) {
  process.exitCode = await runRecordBaselineEntry(process.argv.slice(2));
}
