import type { AponiaRootModule, LoggerService } from "@aponiajs/common";
import { AponiaFactory } from "../packages/platform-elysia/src/index.ts";
import { AponiaFactory as HonoAponiaFactory } from "../packages/platform-hono/src/index.ts";
import { AponiaFactory as H3AponiaFactory } from "../packages/platform-h3/src/index.ts";
import { AponiaFactory as NodeAponiaFactory } from "../packages/platform-node/src/index.ts";

/**
 * The per-example `strictCodegen` check: boots every example with
 * `strictCodegen: true` and records which ones pass.
 *
 * `strictCodegen: true` refuses to boot a route that has no generated
 * invoker, so on the current tree — before the codegen track lands — every
 * example with a route is expected to fail with `UNSAFE_CODE_GENERATION`.
 * That failure is the honest pre-codegen state, not a broken example: the
 * check first boots the same module *without* strict mode, so a failure
 * there is reported as a plain boot failure instead of being mistaken for
 * a codegen refusal. When the codegen track lands, re-running this script
 * is the verification that `strictCodegen: true` passes on every example.
 *
 * Example modules are imported lazily, by path, only when a target boots.
 * A static import would load every example's sources into any process
 * that imports this file — including the coverage lane, which would then
 * count their never-called handlers as uncovered functions and drag the
 * aggregate gate down for code the lane never runs.
 */

export type StrictCodegenPlatform = "elysia" | "hono" | "h3" | "node";

/** One example to check: its name, its platform, and how to boot it. */
export interface StrictCodegenTarget {
  readonly name: string;
  readonly platform: StrictCodegenPlatform;
  /** Boots the example; `strict` adds `strictCodegen: true` to the boot. */
  boot(strict: boolean): Promise<{
    handle(request: Request): Promise<Response> | Response;
    close(): Promise<void>;
  }>;
}

export interface StrictCodegenExampleResult {
  readonly name: string;
  readonly platform: StrictCodegenPlatform;
  readonly passed: boolean;
  /** The error code when the check failed, if the failure carried one. */
  readonly code?: string;
  readonly reason: string;
}

interface BootableApplication {
  handle(request: Request): Promise<Response> | Response;
  close(): Promise<void>;
}

interface ExampleModuleFile {
  readonly AppModule: AponiaRootModule;
}

interface DevtoolsModuleFile {
  readonly createAppModule: (options: {
    readonly devtools: { readonly enabled: boolean; readonly logger: LoggerService };
  }) => AponiaRootModule;
}

interface DevtoolsLoggerFile {
  readonly appLogger: LoggerService;
}

async function loadExampleModule(modulePath: string): Promise<AponiaRootModule> {
  const loaded = (await import(modulePath)) as unknown as ExampleModuleFile;
  return loaded.AppModule;
}

export function elysiaTarget(name: string, modulePath: string): StrictCodegenTarget {
  return Object.freeze({
    name,
    platform: "elysia",
    boot: async (strict: boolean): Promise<BootableApplication> => {
      const module = await loadExampleModule(modulePath);
      return AponiaFactory.create(module, {
        logger: false,
        ...(strict ? { strictCodegen: true } : {}),
      });
    },
  });
}

export function honoTarget(name: string, modulePath: string): StrictCodegenTarget {
  return Object.freeze({
    name,
    platform: "hono",
    boot: async (strict: boolean): Promise<BootableApplication> => {
      const module = await loadExampleModule(modulePath);
      return HonoAponiaFactory.create(module, {
        logger: false,
        ...(strict ? { strictCodegen: true } : {}),
      });
    },
  });
}

export function h3Target(name: string, modulePath: string): StrictCodegenTarget {
  return Object.freeze({
    name,
    platform: "h3",
    boot: async (strict: boolean): Promise<BootableApplication> => {
      const module = await loadExampleModule(modulePath);
      return H3AponiaFactory.create(module, {
        logger: false,
        ...(strict ? { strictCodegen: true } : {}),
      });
    },
  });
}

export function nodeTarget(name: string, modulePath: string): StrictCodegenTarget {
  return Object.freeze({
    name,
    platform: "node",
    boot: async (strict: boolean): Promise<BootableApplication> => {
      const module = await loadExampleModule(modulePath);
      return NodeAponiaFactory.create(module, {
        logger: false,
        ...(strict ? { strictCodegen: true } : {}),
      });
    },
  });
}

/**
 * The devtools example builds its module through a factory instead of
 * exporting it, and the factory takes the same logger the boot does. The
 * check boots it with the surface off, so the boot measures the example
 * rather than the devtools surface. The paths are parameters so tests can
 * point the target at the fixture module instead of the real example.
 */
export function devtoolsTarget(
  modulePath = "../examples/devtools/src/app.module.ts",
  loggerPath = "../examples/devtools/src/logger.ts",
): StrictCodegenTarget {
  return Object.freeze({
    name: "devtools",
    platform: "elysia",
    boot: async (strict: boolean): Promise<BootableApplication> => {
      const { createAppModule } = (await import(modulePath)) as unknown as DevtoolsModuleFile;
      const { appLogger } = (await import(loggerPath)) as unknown as DevtoolsLoggerFile;
      return AponiaFactory.create(
        createAppModule({ devtools: { enabled: false, logger: appLogger } }),
        {
          logger: false,
          ...(strict ? { strictCodegen: true } : {}),
        },
      );
    },
  });
}

/** Every example in `examples/`, one target per directory. */
export const EXAMPLE_STRICT_CODEGEN_TARGETS: readonly StrictCodegenTarget[] = Object.freeze([
  elysiaTarget("basic", "../examples/basic/src/app.module.ts"),
  elysiaTarget("configuration", "../examples/configuration/src/app.module.ts"),
  elysiaTarget("dependency-injection", "../examples/dependency-injection/src/app.module.ts"),
  elysiaTarget("descriptors", "../examples/descriptors/src/app.module.ts"),
  devtoolsTarget(),
  h3Target("eden-treaty-h3", "../examples/eden-treaty-h3/src/app.module.ts"),
  honoTarget("eden-treaty-hono", "../examples/eden-treaty-hono/src/app.module.ts"),
  elysiaTarget("eden-treaty", "../examples/eden-treaty/src/app.module.ts"),
  elysiaTarget("files", "../examples/files/src/app.module.ts"),
  h3Target("h3", "../examples/h3/src/app.module.ts"),
  honoTarget("hono", "../examples/hono/src/app.module.ts"),
  elysiaTarget("lifecycle", "../examples/lifecycle/src/app.module.ts"),
  elysiaTarget("mcp", "../examples/mcp/src/app.module.ts"),
  elysiaTarget("microservices", "../examples/microservices/src/app.module.ts"),
  elysiaTarget("multiple-routers", "../examples/multiple-routers/src/app.module.ts"),
  elysiaTarget("mvc", "../examples/mvc/src/app.module.ts"),
  elysiaTarget("native-plugins", "../examples/native-plugins/src/app.module.ts"),
  h3Target("nitro", "../examples/nitro/src/app.module.ts"),
  nodeTarget("node", "../examples/node/src/app.module.ts"),
  elysiaTarget("reference", "../examples/reference/src/app.module.ts"),
  elysiaTarget("request-parameters", "../examples/request-parameters/src/app.module.ts"),
  elysiaTarget("serverless", "../examples/serverless/src/app.module.ts"),
  elysiaTarget("validation", "../examples/validation/src/app.module.ts"),
  elysiaTarget("websockets", "../examples/websockets/src/app.module.ts"),
]);

function errorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { readonly code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Checks every target: plain boot first, then the strict boot.
 *
 * A target passes only when the strict boot succeeds. A plain-boot failure
 * is reported as such — the strict verdict would be meaningless for an
 * example that cannot boot at all — and a strict-boot failure records the
 * error code the boot refused with.
 *
 * @param targets - The examples to check.
 * @returns One result per target, in target order.
 */
export async function checkExamplesStrictCodegen(
  targets: readonly StrictCodegenTarget[],
): Promise<readonly StrictCodegenExampleResult[]> {
  const results: StrictCodegenExampleResult[] = [];
  for (const target of targets) {
    let plain: BootableApplication | undefined;
    try {
      plain = await target.boot(false);
    } catch (error) {
      results.push(
        Object.freeze({
          name: target.name,
          platform: target.platform,
          passed: false,
          code: errorCode(error),
          reason: `plain boot failed: ${errorMessage(error)}`,
        }),
      );
      continue;
    }
    await plain.close();

    try {
      const strict = await target.boot(true);
      await strict.close();
      results.push(
        Object.freeze({
          name: target.name,
          platform: target.platform,
          passed: true,
          reason: "boots under strictCodegen",
        }),
      );
    } catch (error) {
      results.push(
        Object.freeze({
          name: target.name,
          platform: target.platform,
          passed: false,
          code: errorCode(error),
          reason: `refused under strictCodegen: ${errorMessage(error)}`,
        }),
      );
    }
  }
  return Object.freeze(results);
}

export function formatStrictCodegenResults(results: readonly StrictCodegenExampleResult[]): string {
  const lines = results.map(
    (result) =>
      `${result.passed ? "PASS" : "FAIL"} ${result.name.padEnd(22)} ${result.platform.padEnd(7)} ${result.reason}`,
  );
  const passed = results.filter((result) => result.passed).length;
  lines.push(`strictCodegen: ${passed}/${results.length} examples pass`);
  return lines.join("\n");
}

/**
 * The `bun run scripts/check-examples-strict-codegen.ts` entry: checks
 * every example, prints the table, and returns the process exit code.
 */
export async function runCheckExamplesStrictCodegenEntry(argv: readonly string[]): Promise<number> {
  if (argv.length > 0) {
    throw new Error(`Unknown arguments: ${argv.join(" ")}.`);
  }
  const results = await checkExamplesStrictCodegen(EXAMPLE_STRICT_CODEGEN_TARGETS);
  console.log(formatStrictCodegenResults(results));
  return results.every((result) => result.passed) ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await runCheckExamplesStrictCodegenEntry(process.argv.slice(2));
}
