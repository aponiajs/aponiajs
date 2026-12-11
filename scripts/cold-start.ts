import { cpus } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { medianOf } from "./benchmark.ts";
import type { ColdStartPlatform } from "./cold-start-app.ts";

/**
 * The cold-start harness: spawns `scripts/cold-start-app.ts` as a fresh
 * process and measures process start to a successful `listen`, in decorated
 * and in single-pass mode, on each platform.
 *
 * A cold start is a property of a process, so it cannot be measured
 * in-process: booting a second application in the same process hides the
 * runtime startup cost and reuses the warm module cache. Each spawn is one
 * sample; the report is the median with the full min–max range, because on
 * a shared-CPU machine the range is the measurement and a single spawn
 * proves nothing.
 */

export interface MachineDescription {
  readonly bunVersion: string;
  readonly platform: string;
  readonly arch: string;
  readonly cpu: string;
  readonly cpuCount: number;
}

/** The machine a run was recorded on; every number is meaningless without it. */
export function describeMachine(): MachineDescription {
  const processors = cpus();
  return Object.freeze({
    bunVersion: Bun.version,
    platform: process.platform,
    arch: process.arch,
    cpu: processors[0]?.model ?? "unknown",
    cpuCount: processors.length,
  });
}

export function formatMachine(machine: MachineDescription): string {
  return `Bun ${machine.bunVersion} on ${machine.platform}/${machine.arch}, ${machine.cpu} (${machine.cpuCount} CPUs)`;
}

/** One cold-start mode: decorated boot, or the single-pass pipeline. */
export type ColdStartMode = "decorated" | "single-pass";

/** What one spawn measured, in milliseconds from process start. */
export interface ColdStartSample {
  /** Process start to the child's `READY` line, which `listen` resolving prints. */
  readonly bootMs: number;
  /** Process start to the first HTTP 200 on the plain route. */
  readonly firstResponseMs: number;
}

/** One mode's samples, summarized as a median with the full range. */
export interface ColdStartModeResult {
  readonly platform: ColdStartPlatform;
  readonly mode: ColdStartMode;
  readonly boot: ColdStartSummary;
  readonly firstResponse: ColdStartSummary;
}

export interface ColdStartSummary {
  readonly median: number;
  readonly min: number;
  readonly max: number;
  readonly samples: readonly number[];
}

export interface MeasureColdStartOptions {
  /** Platforms to spawn; defaults to all three. */
  readonly platforms?: readonly ColdStartPlatform[];
  /** Spawns per platform and mode; 5 by default. */
  readonly rounds?: number;
  /** Milliseconds a spawn may take before it counts as a failure; 30,000 by default. */
  readonly timeoutMs?: number;
  /** The child entry to spawn; defaults to `cold-start-app.ts` beside this file. */
  readonly entry?: string;
}

export interface ColdStartMeasurement {
  readonly machine: MachineDescription;
  readonly rounds: number;
  readonly results: readonly ColdStartModeResult[];
}

const PLATFORMS: readonly ColdStartPlatform[] = ["elysia", "hono", "h3"];

function summarize(values: readonly number[]): ColdStartSummary {
  return Object.freeze({
    median: medianOf(values),
    min: Math.min(...values),
    max: Math.max(...values),
    samples: Object.freeze([...values]),
  });
}

/**
 * Spawns one cold-start child and measures it.
 *
 * The child prints `READY <port>` when `listen` resolves; this function
 * records that moment and then fetches the plain route until it answers
 * `200`, so `firstResponseMs` covers a request the booted application
 * really served. A child that exits, closes stdout, or runs past the
 * deadline without reporting readiness fails the spawn with the child's
 * stderr attached, so a broken boot is evidence, not a missing sample.
 *
 * @param entry - The child entry file to spawn under Bun.
 * @param platform - The platform the child boots on.
 * @param singlePass - Whether the child boots with the single-pass pipeline.
 * @param timeoutMs - Milliseconds the spawn may take before it fails.
 * @returns The boot and first-response times, in milliseconds.
 */
export async function measureColdStartSpawn(
  entry: string,
  platform: ColdStartPlatform,
  singlePass: boolean,
  timeoutMs: number,
): Promise<ColdStartSample> {
  const started = performance.now();
  const child = Bun.spawn(
    [process.execPath, entry, `--platform=${platform}`, ...(singlePass ? ["--single-pass"] : [])],
    { stdout: "pipe", stderr: "pipe" },
  );

  const stderrChunks: string[] = [];
  const stderrText = (async (): Promise<void> => {
    const stream = child.stderr;
    if (typeof stream === "number" || stream === null) {
      return;
    }
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      stderrChunks.push(decoder.decode(value, { stream: true }));
    }
  })();

  try {
    const stdout = child.stdout;
    if (typeof stdout === "number" || stdout === null) {
      throw new Error("The cold-start child produced no stdout stream.");
    }
    const port = await waitForReady(stdout, started, timeoutMs);
    const bootMs = performance.now() - started;
    const firstResponseMs = await waitForFirstResponse(port, started, timeoutMs);
    return Object.freeze({ bootMs, firstResponseMs });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    // Stop the child first: a child that never reports READY is still
    // running, and its stderr stream never closes while it runs, so reading
    // stderr before killing it would hang the harness instead of failing it.
    child.kill();
    await child.exited;
    await stderrText.catch(() => undefined);
    const stderr = stderrChunks.join("").trim().slice(-500);
    throw new Error(
      `Cold-start spawn failed on ${platform}${singlePass ? " (single-pass)" : ""}: ${detail}${stderr === "" ? "" : `\nChild stderr: ${stderr}`}`,
    );
  } finally {
    child.kill();
    await child.exited;
  }
}

async function waitForReady(
  stdout: ReadableStream<Uint8Array>,
  started: number,
  timeoutMs: number,
): Promise<number> {
  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    // Drain every complete line already buffered before reading more: a
    // child may print a non-READY line first, and the READY line may arrive
    // in the same chunk, so the buffer must advance past each line it reads.
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line.startsWith("READY ")) {
        const port = Number(line.slice("READY ".length));
        if (!Number.isSafeInteger(port) || port <= 0) {
          throw new Error(`reported an invalid port: ${line}.`);
        }
        return port;
      }
      newline = buffer.indexOf("\n");
    }
    if (performance.now() - started > timeoutMs) {
      throw new Error(`timed out after ${timeoutMs}ms waiting for READY.`);
    }
    const { done, value } = await Promise.race([
      reader.read(),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error("read timed out")), timeoutMs);
      }),
    ]).catch((error: unknown) => {
      if (error instanceof Error && error.message === "read timed out") {
        throw new Error(`timed out after ${timeoutMs}ms waiting for READY.`);
      }
      throw error;
    });
    if (done) {
      throw new Error("exited before reporting READY.");
    }
    buffer += decoder.decode(value, { stream: true });
  }
}

async function waitForFirstResponse(
  port: number,
  started: number,
  timeoutMs: number,
): Promise<number> {
  const url = `http://localhost:${port}/bench/plain`;
  for (;;) {
    try {
      const response = await fetch(url);
      await response.text();
      if (response.status === 200) {
        return performance.now() - started;
      }
    } catch {
      // The listener is up — a refused connection here is a retry, not a failure.
    }
    if (performance.now() - started > timeoutMs) {
      throw new Error(`timed out after ${timeoutMs}ms waiting for the first response.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Measures cold start on every requested platform and mode.
 *
 * Elysia measures decorated mode only: it ignores `singlePassPipeline`, so
 * a single-pass spawn there would report the same kernel twice. Hono and H3
 * measure both modes, so the table shows the decorated baseline beside the
 * new path on the same machine.
 *
 * @param options - Platforms, rounds per mode, timeout, and child entry.
 * @returns The machine, the round count, and one summarized result per mode.
 */
export async function measureColdStart(
  options: MeasureColdStartOptions = {},
): Promise<ColdStartMeasurement> {
  const platforms = options.platforms ?? PLATFORMS;
  const rounds = options.rounds ?? 5;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const entry = options.entry ?? join(import.meta.dir, "cold-start-app.ts");
  if (rounds < 1) {
    throw new Error("measureColdStart requires at least one round.");
  }
  if (timeoutMs < 1) {
    throw new Error("measureColdStart requires a timeout of at least 1ms.");
  }

  const results: ColdStartModeResult[] = [];
  for (const platform of platforms) {
    const modes: readonly ColdStartMode[] =
      platform === "elysia" ? ["decorated"] : ["decorated", "single-pass"];
    for (const mode of modes) {
      const boots: number[] = [];
      const firstResponses: number[] = [];
      for (let round = 0; round < rounds; round++) {
        const sample = await measureColdStartSpawn(
          entry,
          platform,
          mode === "single-pass",
          timeoutMs,
        );
        boots.push(sample.bootMs);
        firstResponses.push(sample.firstResponseMs);
      }
      results.push(
        Object.freeze({
          platform,
          mode,
          boot: summarize(boots),
          firstResponse: summarize(firstResponses),
        }),
      );
    }
  }

  return Object.freeze({
    machine: describeMachine(),
    rounds,
    results: Object.freeze(results),
  });
}

export function formatColdStartResult(result: ColdStartModeResult): string {
  const format = (value: number): string => value.toFixed(1);
  return (
    `${result.platform} (${result.mode})`.padEnd(22) +
    `boot median ${format(result.boot.median).padStart(7)}ms ` +
    `(${format(result.boot.min)}–${format(result.boot.max)})  ` +
    `first response median ${format(result.firstResponse.median).padStart(7)}ms ` +
    `(${format(result.firstResponse.min)}–${format(result.firstResponse.max)})`
  );
}

export interface ColdStartEntryOptions {
  readonly rounds: number;
  readonly platforms: readonly ColdStartPlatform[];
  readonly timeoutMs: number;
  readonly json: boolean;
}

export function parseColdStartArguments(argv: readonly string[]): ColdStartEntryOptions {
  let rounds = 5;
  let platforms: readonly ColdStartPlatform[] = PLATFORMS;
  let timeoutMs = 30_000;
  let json = false;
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
    if (argument === "--json") {
      json = true;
    } else if (argument === "--rounds" || argument.startsWith("--rounds=")) {
      rounds = Number(takeValue("--rounds"));
      if (!Number.isSafeInteger(rounds) || rounds < 1) {
        throw new Error(`Invalid --rounds value: ${argument}.`);
      }
    } else if (argument === "--platforms" || argument.startsWith("--platforms=")) {
      const values = takeValue("--platforms").split(",");
      for (const value of values) {
        if (value !== "elysia" && value !== "hono" && value !== "h3") {
          throw new Error(`Unknown cold-start platform: ${value}.`);
        }
      }
      platforms = values as readonly ColdStartPlatform[];
    } else if (argument === "--timeout-ms" || argument.startsWith("--timeout-ms=")) {
      timeoutMs = Number(takeValue("--timeout-ms"));
      if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
        throw new Error(`Invalid --timeout-ms value: ${argument}.`);
      }
    } else {
      throw new Error(`Unknown cold-start argument: ${argument}.`);
    }
  }
  return Object.freeze({ rounds, platforms, timeoutMs, json });
}

/**
 * The `bun run scripts/cold-start.ts` entry: measures and prints the table.
 *
 * `--json` prints the measurement as JSON instead of the table, for the
 * record in `docs/reference/benchmarks.md`. Returns the process exit code.
 */
export async function runColdStartEntry(argv: readonly string[]): Promise<number> {
  const options = parseColdStartArguments(argv);
  const measurement = await measureColdStart({
    platforms: options.platforms,
    rounds: options.rounds,
    timeoutMs: options.timeoutMs,
  });
  if (options.json) {
    console.log(JSON.stringify(measurement, null, 2));
    return 0;
  }
  console.log(formatMachine(measurement.machine));
  console.log(`cold start: ${measurement.rounds} spawns per platform and mode`);
  for (const result of measurement.results) {
    console.log(formatColdStartResult(result));
  }
  return 0;
}

if (import.meta.main) {
  process.exitCode = await runColdStartEntry(process.argv.slice(2));
}
