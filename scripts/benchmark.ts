import { performance } from "node:perf_hooks";
import {
  APP_GUARD,
  APP_PIPE,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Post,
  UseGuards,
  UseInterceptors,
  createToken,
  type CanActivate,
  type ExecutionContext,
  type Interceptor,
  type PipeTransform,
} from "@aponiajs/common";
import { t } from "elysia";
import { AponiaFactory } from "../packages/platform-elysia/src/index.ts";
import type { AponiaApplication } from "../packages/platform-elysia/src/index.ts";
import { AponiaFactory as HonoAponiaFactory } from "../packages/platform-hono/src/index.ts";
import { AponiaFactory as H3AponiaFactory } from "../packages/platform-h3/src/index.ts";

/** One measured scenario: a name and the work one iteration performs. */
export interface BenchmarkCase {
  readonly name: string;
  run(): unknown;
}

/** What one case measured. Numbers are seconds-normalized operations per second. */
export interface BenchmarkResult {
  readonly name: string;
  readonly iterations: number;
  readonly opsPerSecond: number;
}

export interface BenchmarkOptions {
  /** Measured iterations per case. */
  readonly iterations?: number;
  /** Unmeasured iterations run first, so a lazy path is not counted as slow. */
  readonly warmup?: number;
}

const SINGLETON = createToken<string>("BENCHMARK_SINGLETON");

@Injectable()
class NoopGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

@Injectable()
class RejectGuard implements CanActivate {
  canActivate(): boolean {
    return false;
  }
}

@Injectable()
class PassthroughInterceptor implements Interceptor {
  interceptBefore(_context: ExecutionContext): void {}

  interceptAfter(_context: ExecutionContext, response: unknown): unknown {
    return response;
  }
}

@Injectable()
class UpperPipe implements PipeTransform {
  transform(value: unknown): unknown {
    return typeof value === "string" ? value.toUpperCase() : value;
  }
}

@Controller("bench")
@UseGuards(NoopGuard)
class BenchController {
  @Get("plain")
  plain(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Post("validated", { body: t.Object({ name: t.String() }) })
  validated(@Body() body: { readonly name: string }): string {
    return body.name;
  }

  @Post("piped")
  piped(@Body("name") name: string): string {
    return name;
  }

  @Get("denied")
  @UseGuards(RejectGuard)
  denied(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("boom")
  boom(): { readonly ok: boolean } {
    throw new Error("benchmark boom");
  }

  @Get("intercepted")
  @UseInterceptors(PassthroughInterceptor)
  intercepted(): { readonly ok: boolean } {
    return { ok: true };
  }
}

@Module({
  controllers: [BenchController],
  providers: [
    NoopGuard,
    RejectGuard,
    PassthroughInterceptor,
    UpperPipe,
    { provide: SINGLETON, useValue: "value" },
    { provide: APP_GUARD, useValue: NoopGuard },
    { provide: APP_PIPE, useValue: UpperPipe },
  ],
})
class BenchmarkModule {}

export async function createBenchmarkApplication(): Promise<AponiaApplication> {
  return AponiaFactory.create(BenchmarkModule, { logger: false });
}

/**
 * The smallest module that boots on every platform: one plain route, no
 * guards, pipes, or schemas. The listen cases boot it on Elysia, Hono, and
 * H3 so the three platforms answer the same route over a real socket.
 */
@Controller("bench")
class ListenBenchController {
  @Get("plain")
  plain(): { readonly ok: boolean } {
    return { ok: true };
  }
}

@Module({ controllers: [ListenBenchController] })
export class ListenBenchmarkModule {}

/** The surface a listen case needs, shared by all three platforms. */
export interface ListeningApplication {
  handle(request: Request): Promise<Response> | Response;
  listen(port: number): Promise<unknown>;
  getUrl(): string;
  close(): Promise<void>;
}

export interface ListeningBenchmark {
  readonly cases: readonly BenchmarkCase[];
  close(): Promise<void>;
}

/**
 * Boots the plain module on Elysia, Hono, and H3, binds each to an
 * ephemeral port, and returns one real-HTTP case per platform. Each case
 * performs a `fetch` round trip and consumes the body, so the measurement
 * covers the socket, the platform's request handling, and the client — the
 * part an in-process `handle` call never touches.
 *
 * The caller closes the returned benchmark, which stops all three servers.
 */
export async function listenBenchmarkCases(): Promise<ListeningBenchmark> {
  const platforms: readonly {
    readonly name: string;
    readonly create: () => Promise<ListeningApplication>;
  }[] = [
    {
      name: "Elysia",
      create: () => AponiaFactory.create(ListenBenchmarkModule, { logger: false }),
    },
    {
      name: "Hono",
      create: () => HonoAponiaFactory.create(ListenBenchmarkModule, { logger: false }),
    },
    {
      name: "H3",
      create: () => H3AponiaFactory.create(ListenBenchmarkModule, { logger: false }),
    },
  ];

  const applications: ListeningApplication[] = [];
  const cases: BenchmarkCase[] = [];
  for (const platform of platforms) {
    const app = await platform.create();
    applications.push(app);
    await app.listen(0);
    const url = `${app.getUrl()}/bench/plain`;
    cases.push(
      Object.freeze({
        name: `GET /bench/plain over HTTP (${platform.name})`,
        run: async () => {
          const response = await fetch(url);
          await response.text();
          return response.status;
        },
      }),
    );
  }

  return Object.freeze({
    cases: Object.freeze(cases),
    close: async () => {
      for (const app of applications) {
        await app.close();
      }
    },
  });
}

function request(path: string, init?: RequestInit): Request {
  return new Request(`http://localhost${path}`, init);
}

const postJson = {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ name: "benchmark" }),
} as const;

/** The two operations a benchmark case needs from any booted application. */
export interface BenchmarkableApplication {
  get(token: unknown): unknown;
  handle(request: Request): Promise<Response> | Response;
}

/**
 * The scenarios this release measures, built against a booted application.
 *
 * Each case isolates one layer a request crosses: the container's own
 * resolution, routing with and without a guard, and body validation. The
 * denial, failure, and interceptor cases measure the paths a happy-path
 * benchmark never touches: a guard refusing with `403`, a handler throwing
 * into the default Problem Details mapping, and an interceptor's two halves
 * running around the handler. The comparison is AponiaJS against itself
 * between releases, not against another framework: a number that moves is
 * attributable to this repository.
 */
export function benchmarkCases(app: BenchmarkableApplication): readonly BenchmarkCase[] {
  return Object.freeze([
    Object.freeze({
      name: "container.get (singleton)",
      run: () => app.get(SINGLETON),
    }),
    Object.freeze({
      name: "GET /bench/plain (guard + JSON)",
      run: () => app.handle(request("/bench/plain")),
    }),
    Object.freeze({
      name: "POST /bench/validated (body schema)",
      run: () => app.handle(request("/bench/validated", postJson)),
    }),
    Object.freeze({
      name: "POST /bench/piped (application pipe)",
      run: () => app.handle(request("/bench/piped", postJson)),
    }),
    Object.freeze({
      name: "GET /bench/denied (guard rejects)",
      run: () => app.handle(request("/bench/denied")),
    }),
    Object.freeze({
      name: "GET /bench/boom (handler throws)",
      run: () => app.handle(request("/bench/boom")),
    }),
    Object.freeze({
      name: "GET /bench/intercepted (interceptor)",
      run: () => app.handle(request("/bench/intercepted")),
    }),
  ]);
}

/**
 * Runs every case and reports operations per second.
 *
 * A benchmark is evidence, not a test: it boots an application, measures, and
 * closes it. Callers that only need the shape — the guard spec — pass a tiny
 * iteration count.
 *
 * @param options - Iteration and warmup counts.
 * @returns One frozen result per case, in declaration order.
 */
export async function runBenchmark(
  options: BenchmarkOptions = {},
): Promise<readonly BenchmarkResult[]> {
  const iterations = options.iterations ?? 2_000;
  const warmup = options.warmup ?? 100;
  const app = await createBenchmarkApplication();
  const listening = await listenBenchmarkCases();

  try {
    const results: BenchmarkResult[] = [];
    for (const benchmarkCase of [...benchmarkCases(app), ...listening.cases]) {
      for (let index = 0; index < warmup; index++) {
        await benchmarkCase.run();
      }

      const started = performance.now();
      for (let index = 0; index < iterations; index++) {
        await benchmarkCase.run();
      }
      const elapsed = performance.now() - started;

      results.push(
        Object.freeze({
          name: benchmarkCase.name,
          iterations,
          opsPerSecond: iterations / (elapsed / 1_000),
        }),
      );
    }
    return Object.freeze(results);
  } finally {
    await listening.close();
    await app.close();
  }
}

export function formatBenchmarkResult(result: BenchmarkResult): string {
  return `${result.name.padEnd(42)} ${Math.round(result.opsPerSecond)
    .toString()
    .padStart(9)} ops/s  (${result.iterations} iterations)`;
}

/** What one concurrent run held under a fixed deadline. */
export interface SoakResult {
  readonly requests: number;
  readonly failures: number;
  readonly requestsPerSecond: number;
  readonly p50Ms: number;
  readonly p99Ms: number;
}

export interface SoakOptions {
  /** How long the load runs, in seconds. */
  readonly seconds?: number;
  /** Requests kept in flight at once. */
  readonly concurrency?: number;
}

/**
 * Keeps concurrent requests flowing for a fixed time and reports what the
 * application answered.
 *
 * A soak is the one measurement a single-request benchmark cannot make: whether
 * the request path stays healthy while several requests share it. It asserts
 * nothing — the guard spec only checks the report's shape — and the caller
 * reads the failure count and the tail latency.
 *
 * @param options - Duration and concurrency.
 * @returns The request count, failures, throughput, and p50/p99 latency.
 */
export async function runSoak(options: SoakOptions = {}): Promise<SoakResult> {
  const seconds = options.seconds ?? 10;
  const concurrency = options.concurrency ?? 16;
  const app = await createBenchmarkApplication();
  const deadline = performance.now() + seconds * 1_000;
  const latencies: number[] = [];
  let failures = 0;

  try {
    const worker = async (): Promise<void> => {
      while (performance.now() < deadline) {
        const started = performance.now();
        const response = await app.handle(request("/bench/plain"));
        await response.text();
        latencies.push(performance.now() - started);
        if (response.status !== 200) {
          failures++;
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } finally {
    await app.close();
  }

  const sorted = [...latencies].sort((left, right) => left - right);
  return Object.freeze({
    requests: sorted.length,
    failures,
    requestsPerSecond: sorted.length / seconds,
    p50Ms: percentile(sorted, 0.5),
    p99Ms: percentile(sorted, 0.99),
  });
}

function percentile(sorted: readonly number[], quantile: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const index = Math.min(sorted.length - 1, Math.floor(quantile * sorted.length));
  return sorted[index] ?? 0;
}

/** The median of a non-empty sample; the middle value, or the mean of the two middle values. */
export function medianOf(values: readonly number[]): number {
  if (values.length === 0) {
    throw new Error("medianOf requires at least one value.");
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[middle] as number;
  }
  return ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/** What one case measured across interleaved rounds in one mode. */
export interface InterleavedModeResult {
  readonly median: number;
  readonly min: number;
  readonly max: number;
  readonly samples: readonly number[];
}

/** One case compared old-vs-new, with the full spread of both modes. */
export interface InterleavedCaseResult {
  readonly name: string;
  readonly old: InterleavedModeResult;
  readonly current: InterleavedModeResult;
  /** `current.median / old.median`; above 1 means the new mode measured faster. */
  readonly ratio: number;
}

export interface InterleavedComparisonOptions {
  /** Alternating rounds per mode; each round measures every case once per mode. */
  readonly rounds?: number;
  /** Measured iterations per case per round. */
  readonly iterations?: number;
  /** Unmeasured iterations run first, so a lazy path is not counted as slow. */
  readonly warmup?: number;
}

/** Every case compared, plus the control case that runs identical code in both modes. */
export interface InterleavedComparison {
  readonly cases: readonly InterleavedCaseResult[];
  readonly control: InterleavedCaseResult;
  readonly rounds: number;
  readonly iterations: number;
  readonly bunVersion: string;
}

const CONTROL_NAME = "control (pure compute loop, identical code)";

async function measureCase(
  benchmarkCase: BenchmarkCase,
  iterations: number,
  warmup: number,
): Promise<number> {
  for (let index = 0; index < warmup; index++) {
    await benchmarkCase.run();
  }
  const started = performance.now();
  for (let index = 0; index < iterations; index++) {
    await benchmarkCase.run();
  }
  return iterations / ((performance.now() - started) / 1_000);
}

function summarize(samples: readonly number[]): InterleavedModeResult {
  return Object.freeze({
    median: medianOf(samples),
    min: Math.min(...samples),
    max: Math.max(...samples),
    samples: Object.freeze([...samples]),
  });
}

/**
 * Compares the old pipeline against the single-pass pipeline on Hono, in one
 * process, with rounds interleaved per case.
 *
 * One process, alternating order: round `r` measures the old mode first when
 * `r` is even and the new mode first when `r` is odd, so a slow stretch of
 * the shared CPU cannot land on one mode for every round. The medians are
 * reported with the full min–max range of every round, because on this
 * machine the range is the measurement: a ratio whose two ranges overlap is
 * not a speedup, it is noise.
 *
 * The control case is a pure compute loop with no framework code, measured
 * identically in both modes. If the control's ratio strays from 1 by as much
 * as a case's ratio does, the harness cannot tell the modes apart on this
 * machine and the verdict for that case is open, not a speedup or a
 * regression.
 *
 * Elysia is not compared here: it ignores `singlePassPipeline`, so both
 * modes would measure the same kernel.
 *
 * @param options - Rounds, iterations, and warmup counts.
 * @returns One compared case per benchmark case, plus the control case.
 */
export async function runInterleavedComparison(
  options: InterleavedComparisonOptions = {},
): Promise<InterleavedComparison> {
  const rounds = options.rounds ?? 5;
  const iterations = options.iterations ?? 2_000;
  const warmup = options.warmup ?? 100;
  if (rounds < 1) {
    throw new Error("runInterleavedComparison requires at least one round.");
  }
  if (iterations < 1) {
    throw new Error("runInterleavedComparison requires at least one iteration.");
  }

  const oldApp = await HonoAponiaFactory.create(BenchmarkModule, { logger: false });
  const newApp = await HonoAponiaFactory.create(BenchmarkModule, {
    logger: false,
    singlePassPipeline: true,
  });

  try {
    const oldCases = benchmarkCases(oldApp);
    const newCases = benchmarkCases(newApp);
    const caseNames = oldCases.map((benchmarkCase) => benchmarkCase.name);
    const oldSamples = new Map<string, number[]>();
    const newSamples = new Map<string, number[]>();
    for (const name of [...caseNames, CONTROL_NAME]) {
      oldSamples.set(name, []);
      newSamples.set(name, []);
    }

    const control = Object.freeze({
      name: CONTROL_NAME,
      run: () => {
        let total = 0;
        for (let index = 0; index < 1_000; index++) {
          total += index;
        }
        return total;
      },
    });

    for (let round = 0; round < rounds; round++) {
      const order = round % 2 === 0 ? (["old", "new"] as const) : (["new", "old"] as const);
      for (const mode of order) {
        const cases = mode === "old" ? oldCases : newCases;
        const samples = mode === "old" ? oldSamples : newSamples;
        for (const [index, benchmarkCase] of cases.entries()) {
          const name = caseNames[index] as string;
          (samples.get(name) as number[]).push(
            await measureCase(benchmarkCase, iterations, warmup),
          );
        }
        (samples.get(CONTROL_NAME) as number[]).push(
          await measureCase(control, iterations, warmup),
        );
      }
      if (typeof Bun.gc === "function") {
        Bun.gc(true);
      }
    }

    const compared = caseNames.map((name) => {
      const old = summarize(oldSamples.get(name) as readonly number[]);
      const current = summarize(newSamples.get(name) as readonly number[]);
      return Object.freeze({
        name,
        old,
        current,
        ratio: current.median / old.median,
      });
    });
    const controlOld = summarize(oldSamples.get(CONTROL_NAME) as readonly number[]);
    const controlNew = summarize(newSamples.get(CONTROL_NAME) as readonly number[]);
    return Object.freeze({
      cases: Object.freeze(compared),
      control: Object.freeze({
        name: CONTROL_NAME,
        old: controlOld,
        current: controlNew,
        ratio: controlNew.median / controlOld.median,
      }),
      rounds,
      iterations,
      bunVersion: Bun.version,
    });
  } finally {
    await oldApp.close();
    await newApp.close();
  }
}

export function formatInterleavedResult(result: InterleavedCaseResult): string {
  const format = (value: number): string => Math.round(value).toLocaleString("en-US");
  return (
    `${result.name.padEnd(42)} old ${format(result.old.median).padStart(12)} ` +
    `(${format(result.old.min)}–${format(result.old.max)})  new ${format(result.current.median).padStart(12)} ` +
    `(${format(result.current.min)}–${format(result.current.max)})  ${result.ratio.toFixed(2)}x`
  );
}

/** One baseline case checked against its measurement. */
export interface BenchmarkGateCaseResult {
  readonly name: string;
  readonly baseline: number;
  readonly measured: number;
  /** `measured / baseline`; below `1 - threshold` is a regression. */
  readonly ratio: number;
  readonly passed: boolean;
}

/** The verdict of comparing measured results against a baseline. */
export interface BenchmarkGateVerdict {
  readonly passed: boolean;
  readonly threshold: number;
  readonly results: readonly BenchmarkGateCaseResult[];
  /** Baseline cases with no measurement; each one fails the gate. */
  readonly missing: readonly string[];
}

/**
 * Compares measured results against a baseline, purely.
 *
 * A case passes when its measured ops/s is at least `baseline * (1 -
 * threshold)`. A measured case with no baseline entry is ignored: it is a
 * new case, not a regression. A baseline case with no measurement fails the
 * gate, because an unmeasured case cannot prove it did not regress.
 *
 * @param measured - One result per measured case.
 * @param baseline - Baseline ops/s per case name.
 * @param threshold - The fraction below baseline that still passes (0.10 by default).
 * @returns The per-case verdict and whether the gate passes.
 */
export function compareBenchmarkResults(
  measured: readonly BenchmarkResult[],
  baseline: ReadonlyMap<string, number>,
  threshold = 0.1,
): BenchmarkGateVerdict {
  if (threshold < 0 || threshold > 1) {
    throw new Error("compareBenchmarkResults requires a threshold between 0 and 1.");
  }
  const byName = new Map(measured.map((result) => [result.name, result.opsPerSecond]));
  const results: BenchmarkGateCaseResult[] = [];
  const missing: string[] = [];
  for (const [name, baselineOps] of baseline) {
    const measuredOps = byName.get(name);
    if (measuredOps === undefined) {
      missing.push(name);
      continue;
    }
    const ratio = measuredOps / baselineOps;
    results.push(
      Object.freeze({
        name,
        baseline: baselineOps,
        measured: measuredOps,
        ratio,
        passed: ratio >= 1 - threshold,
      }),
    );
  }
  return Object.freeze({
    passed: results.every((result) => result.passed) && missing.length === 0,
    threshold,
    results: Object.freeze(results),
    missing: Object.freeze(missing),
  });
}

if (import.meta.main) {
  if (process.argv.includes("--compare")) {
    const comparison = await runInterleavedComparison();
    console.log(
      `interleaved old-vs-new on Hono, ${comparison.rounds} rounds, ${comparison.iterations} iterations per case, Bun ${comparison.bunVersion}`,
    );
    for (const result of comparison.cases) {
      console.log(formatInterleavedResult(result));
    }
    console.log(formatInterleavedResult(comparison.control));
    process.exitCode = 0;
  } else {
    for (const result of await runBenchmark()) {
      console.log(formatBenchmarkResult(result));
    }
  }

  if (process.argv.includes("--soak")) {
    const soak = await runSoak();
    console.log(
      `soak ${soak.requests} requests, ${soak.failures} failures, ${Math.round(soak.requestsPerSecond)} req/s, p50 ${soak.p50Ms.toFixed(1)}ms, p99 ${soak.p99Ms.toFixed(1)}ms`,
    );
  }
}
