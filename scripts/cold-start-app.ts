import { AponiaFactory } from "../packages/platform-elysia/src/index.ts";
import { AponiaFactory as HonoAponiaFactory } from "../packages/platform-hono/src/index.ts";
import { AponiaFactory as H3AponiaFactory } from "../packages/platform-h3/src/index.ts";
import { ListenBenchmarkModule } from "./benchmark.ts";

/**
 * The cold-start child: boots the one-route listen module on one platform
 * and reports `READY <port>` on stdout the moment `listen` resolves, then
 * keeps serving until it is killed. The parent harness
 * (`scripts/cold-start.ts`) spawns this file and measures process start to
 * that line, which is the process-start-to-listen cold start the plan asks
 * for — not an in-process boot, which would hide the runtime startup cost.
 *
 * The module is the same minimal module `scripts/benchmark.ts` measures
 * over HTTP: one plain route, no guards, pipes, or schemas, so the cold
 * start measures boot and listen, not application work.
 */

export type ColdStartPlatform = "elysia" | "hono" | "h3";

export interface ColdStartAppOptions {
  /** The platform to boot on; `elysia` ignores `singlePass`. */
  readonly platform: ColdStartPlatform;
  /** Boots through the single-pass pipeline where the platform honors it. */
  readonly singlePass: boolean;
  /** Where the `READY <port>` line goes; `console.log` in the child process. */
  readonly report?: (line: string) => void;
}

export interface ColdStartApp {
  readonly url: string;
  close(): Promise<void>;
}

/** The surface a cold-start child needs from any booted application. */
export interface ColdStartListeningApplication {
  listen(port: number): Promise<unknown>;
  getUrl(): string;
  close(): Promise<void>;
}

const factories: Readonly<
  Record<ColdStartPlatform, (singlePass: boolean) => Promise<ColdStartListeningApplication>>
> = {
  elysia: () => AponiaFactory.create(ListenBenchmarkModule, { logger: false }),
  hono: (singlePass) =>
    HonoAponiaFactory.create(ListenBenchmarkModule, {
      logger: false,
      singlePassPipeline: singlePass,
    }),
  h3: (singlePass) =>
    H3AponiaFactory.create(ListenBenchmarkModule, {
      logger: false,
      singlePassPipeline: singlePass,
    }),
};

/**
 * Boots the listen module on `options.platform` and reports readiness.
 *
 * The application listens on an ephemeral port, so the parent can spawn
 * several children without port collisions. The returned `close` stops the
 * application; the child process itself stays alive serving until it is
 * killed, which is what makes the parent's spawn-to-READY timing a real
 * cold start.
 *
 * @param options - The platform, the pipeline mode, and the readiness reporter.
 * @returns The application URL and a close function.
 */
export async function runColdStartApp(options: ColdStartAppOptions): Promise<ColdStartApp> {
  const factory = factories[options.platform];
  if (factory === undefined) {
    throw new Error(`Unknown cold-start platform: ${options.platform}.`);
  }
  const application = await factory(options.singlePass);
  await application.listen(0);
  const url = application.getUrl();
  (options.report ?? console.log)(`READY ${new URL(url).port}`);
  return Object.freeze({
    url,
    close: () => application.close(),
  });
}

export function parseColdStartAppArguments(argv: readonly string[]): ColdStartAppOptions {
  let platform: ColdStartPlatform = "hono";
  let singlePass = false;
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index] as string;
    if (argument === "--single-pass") {
      singlePass = true;
    } else if (argument === "--platform" || argument.startsWith("--platform=")) {
      const inline = argument.slice("--platform=".length);
      let value = inline;
      if (value === "") {
        const next = argv[index + 1];
        if (next === undefined) {
          throw new Error("Missing value for --platform.");
        }
        index++;
        value = next;
      }
      if (value !== "elysia" && value !== "hono" && value !== "h3") {
        throw new Error(`Unknown cold-start platform: ${value}.`);
      }
      platform = value;
    } else {
      throw new Error(`Unknown cold-start argument: ${argument}.`);
    }
  }
  return Object.freeze({ platform, singlePass });
}

if (import.meta.main) {
  await runColdStartApp(parseColdStartAppArguments(process.argv.slice(2)));
}
