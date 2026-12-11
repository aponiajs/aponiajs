import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { AponiaRootModule, LoggerService } from "@aponiajs/common";
import { generateInvokers } from "../packages/cli/src/index.ts";
import { AponiaFactory } from "../packages/platform-elysia/src/index.ts";
import { AponiaFactory as HonoAponiaFactory } from "../packages/platform-hono/src/index.ts";
import { AponiaFactory as H3AponiaFactory } from "../packages/platform-h3/src/index.ts";
import { AponiaFactory as NodeAponiaFactory } from "../packages/platform-node/src/index.ts";
import { AponiaFactory as DenoAponiaFactory } from "../packages/platform-deno/src/index.ts";

/**
 * The per-example `strictCodegen` check: boots every example with
 * `strictCodegen: true` and records which ones pass.
 *
 * `strictCodegen: true` refuses to boot a route that has no generated
 * invoker, so the strict boot first generates invokers for the example —
 * the same `buildExample` flow `packages/cli/src/strict-codegen-examples.spec.ts`
 * proves the mechanism with: the example's sources are copied beside the
 * workspace, `generateInvokers` runs over the copy, and the copy's module
 * and artifact are booted together. A target that cannot be prepared — the
 * test fixture, which is not an example directory — boots strictly without
 * invokers instead, so the refusal is reported as the mechanism working.
 * An example with no HTTP route at all — no controller method carries an HTTP
 * method decorator — likewise boots strictly without invokers: there is no
 * route an invoker could cover, so the example passes vacuously. That skip is
 * fail-closed: the strict boot refuses any real HTTP route that has no
 * invoker, so a decorator the scan missed can only fail the check, never
 * pass it falsely.
 * The check first boots the same module *without* strict mode, so a failure
 * there is reported as a plain boot failure instead of being mistaken for
 * a codegen refusal.
 *
 * Example modules are imported lazily, by path, only when a target boots.
 * A static import would load every example's sources into any process
 * that imports this file — including the coverage lane, which would then
 * count their never-called handlers as uncovered functions and drag the
 * aggregate gate down for code the lane never runs.
 */

export type StrictCodegenPlatform = "elysia" | "hono" | "h3" | "node" | "deno";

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

/**
 * The generated invokers a factory accepts, from the Elysia factory's
 * options: every platform takes the same `invokers` shape through the
 * shared application options.
 */
type GeneratedInvokers = NonNullable<Parameters<typeof AponiaFactory.create>[1]>["invokers"];

/** A strict boot prepared from generated invokers, with its cleanup. */
interface PreparedStrictBoot {
  readonly module: AponiaRootModule;
  readonly invokers: GeneratedInvokers;
  /** Removes the temporary copy the invokers were generated from. */
  readonly cleanup: () => Promise<void>;
}

/**
 * The example name a module path names, or `undefined` when the path is not
 * an example's `app.module.ts` — the test fixture.
 */
function exampleNameFromModulePath(modulePath: string): string | undefined {
  const match = /examples\/([^/]+)\/src\/app\.module\.ts$/.exec(modulePath);
  return match?.[1];
}

/**
 * The HTTP method decorators: the eight `createRouteDecorator` factories in
 * `packages/common/src/decorators/decorators.ts`. A use names the decorator
 * followed by its argument list.
 */
const httpRouteDecoratorPattern = /@(?:Get|Post|Put|Patch|Delete|Head|Options|All)\s*\(/;

/** The sources generation reads: TypeScript files other than generated modules and specs. */
function isScannedSource(entry: string): boolean {
  return entry.endsWith(".ts") && !entry.endsWith(".generated.ts") && !entry.endsWith(".spec.ts");
}

/**
 * Whether one example's `src/` carries an HTTP route.
 *
 * The scan reads the same files generation runs over, so a file generation
 * never sees cannot keep an example out of the vacuous path. A match only
 * decides that generation runs; a decorator the scan misses is still caught
 * by the strict boot, which refuses the route without an invoker.
 */
export async function exampleHasHttpRoutes(exampleName: string): Promise<boolean> {
  const sourceRoot = join(import.meta.dir, "..", "examples", exampleName, "src");
  const pending: string[] = [sourceRoot];
  while (pending.length > 0) {
    const directory = pending.pop() as string;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        pending.push(path);
      } else if (isScannedSource(entry.name)) {
        if (httpRouteDecoratorPattern.test(await readFile(path, "utf8"))) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Generates invokers for one example, mirroring the `buildExample` flow in
 * `packages/cli/src/strict-codegen-examples.spec.ts`: the example's sources
 * are copied beside the workspace, `generateInvokers` runs over the copy,
 * and the copy's module and artifact are imported together, so the invoker
 * map's controller tokens are the copy's own classes.
 *
 * Returns `undefined` when the module path is not an example's
 * `app.module.ts` — the test fixture — so the caller boots strictly without
 * invokers and the refusal is reported as today. Throws when generation
 * declines a declaration or fails, so the decline is reported instead of
 * being masked by a boot refusal.
 */
/**
 * Copies one example beside the workspace, generates its invokers, and loads
 * the copy's module beside the generated artifact.
 *
 * Exported for the spec: the decline and load-failure paths below are the
 * checker's own failure modes, and only a direct call can exercise them — no
 * example that passes the check declines generation.
 */
export async function prepareStrictBoot(
  name: string,
  modulePath: string,
  loadFromCopy: (directory: string) => Promise<AponiaRootModule>,
): Promise<PreparedStrictBoot | undefined> {
  const exampleName = exampleNameFromModulePath(modulePath);
  if (exampleName === undefined) {
    return undefined;
  }
  const sourceRoot = join(import.meta.dir, "..", "examples", exampleName, "src");
  const directory = await mkdtemp(
    join(import.meta.dir, "..", "examples", exampleName, "node_modules", ".aponia-strict-"),
  );
  const cleanup = async (): Promise<void> => {
    await rm(directory, { recursive: true, force: true });
  };
  try {
    await cp(sourceRoot, join(directory, "src"), {
      recursive: true,
      filter: (source) => !source.endsWith(".generated.ts") && !source.endsWith(".spec.ts"),
    });
    await Bun.write(
      join(directory, "aponia-cli.json"),
      `${JSON.stringify({ sourceRoot: "src" }, undefined, 2)}\n`,
    );
    const result = await generateInvokers({ cwd: directory, dryRun: false });
    if (result.declined.length > 0 || result.routeMapDeclined.length > 0) {
      const declines = [
        ...result.declined.map((decline) => `${decline.module}: ${decline.reason}`),
        ...result.routeMapDeclined.map((decline) => `${decline.controller}: ${decline.reason}`),
      ];
      throw new Error(
        `${name}: generateInvokers declined ${declines.length} declaration(s): ${declines.join("; ")}`,
      );
    }
    const { controllerInvokerArtifact } = (await import(
      join(directory, "src", "invokers.generated.ts")
    )) as { readonly controllerInvokerArtifact: GeneratedInvokers };
    const module = await loadFromCopy(directory);
    return Object.freeze({ module, invokers: controllerInvokerArtifact, cleanup });
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/**
 * Wraps a booted application so closing it also removes the temporary copy
 * its generated invokers came from. The copy must live until the application
 * closes: the booted module was imported from it.
 */
function withCleanup(
  application: BootableApplication,
  cleanup: () => Promise<void>,
): BootableApplication {
  return Object.freeze({
    handle: (request: Request) => application.handle(request),
    close: async () => {
      try {
        await application.close();
      } finally {
        await cleanup();
      }
    },
  });
}

/**
 * Boots one example strictly: with generated invokers when they can be
 * prepared, without them when the target is not an example directory (the
 * test fixture), so the refusal is reported as today — and without them
 * when the example has no HTTP route at all, so it passes vacuously.
 */
async function strictBoot(
  name: string,
  modulePath: string,
  loadFromCopy: (directory: string) => Promise<AponiaRootModule>,
  loadOriginal: () => Promise<AponiaRootModule>,
  create: (
    module: AponiaRootModule,
    invokers: GeneratedInvokers | undefined,
  ) => Promise<BootableApplication>,
): Promise<BootableApplication> {
  const exampleName = exampleNameFromModulePath(modulePath);
  if (exampleName !== undefined && !(await exampleHasHttpRoutes(exampleName))) {
    // No HTTP route exists for an invoker to cover, so there is nothing to
    // generate. The strict boot still refuses any route the scan missed:
    // a route without an invoker fails the boot rather than passing it.
    return create(await loadOriginal(), undefined);
  }
  const prepared = await prepareStrictBoot(name, modulePath, loadFromCopy);
  if (prepared === undefined) {
    return create(await loadOriginal(), undefined);
  }
  try {
    const application = await create(prepared.module, prepared.invokers);
    return withCleanup(application, prepared.cleanup);
  } catch (error) {
    await prepared.cleanup();
    throw error;
  }
}

export function elysiaTarget(
  name: string,
  modulePath: string,
  options: { readonly allowDecoratedFallback?: boolean } = {},
): StrictCodegenTarget {
  return Object.freeze({
    name,
    platform: "elysia",
    boot: async (strict: boolean): Promise<BootableApplication> => {
      if (!strict) {
        return AponiaFactory.create(await loadExampleModule(modulePath), { logger: false });
      }
      return strictBoot(
        name,
        modulePath,
        (directory) => loadExampleModule(join(directory, "src", "app.module.ts")),
        () => loadExampleModule(modulePath),
        (module, invokers) =>
          AponiaFactory.create(module, {
            logger: false,
            strictCodegen: true,
            ...(options.allowDecoratedFallback === true ? { allowDecoratedFallback: true } : {}),
            ...(invokers === undefined ? {} : { invokers }),
          }),
      );
    },
  });
}

export function honoTarget(name: string, modulePath: string): StrictCodegenTarget {
  return Object.freeze({
    name,
    platform: "hono",
    boot: async (strict: boolean): Promise<BootableApplication> => {
      if (!strict) {
        return HonoAponiaFactory.create(await loadExampleModule(modulePath), { logger: false });
      }
      return strictBoot(
        name,
        modulePath,
        (directory) => loadExampleModule(join(directory, "src", "app.module.ts")),
        () => loadExampleModule(modulePath),
        (module, invokers) =>
          HonoAponiaFactory.create(module, {
            logger: false,
            strictCodegen: true,
            ...(invokers === undefined ? {} : { invokers }),
          }),
      );
    },
  });
}

export function h3Target(name: string, modulePath: string): StrictCodegenTarget {
  return Object.freeze({
    name,
    platform: "h3",
    boot: async (strict: boolean): Promise<BootableApplication> => {
      if (!strict) {
        return H3AponiaFactory.create(await loadExampleModule(modulePath), { logger: false });
      }
      return strictBoot(
        name,
        modulePath,
        (directory) => loadExampleModule(join(directory, "src", "app.module.ts")),
        () => loadExampleModule(modulePath),
        (module, invokers) =>
          H3AponiaFactory.create(module, {
            logger: false,
            strictCodegen: true,
            ...(invokers === undefined ? {} : { invokers }),
          }),
      );
    },
  });
}

export function nodeTarget(name: string, modulePath: string): StrictCodegenTarget {
  return Object.freeze({
    name,
    platform: "node",
    boot: async (strict: boolean): Promise<BootableApplication> => {
      if (!strict) {
        return NodeAponiaFactory.create(await loadExampleModule(modulePath), { logger: false });
      }
      return strictBoot(
        name,
        modulePath,
        (directory) => loadExampleModule(join(directory, "src", "app.module.ts")),
        () => loadExampleModule(modulePath),
        (module, invokers) =>
          NodeAponiaFactory.create(module, {
            logger: false,
            strictCodegen: true,
            ...(invokers === undefined ? {} : { invokers }),
          }),
      );
    },
  });
}

export function denoTarget(name: string, modulePath: string): StrictCodegenTarget {
  return Object.freeze({
    name,
    platform: "deno",
    boot: async (strict: boolean): Promise<BootableApplication> => {
      if (!strict) {
        return DenoAponiaFactory.create(await loadExampleModule(modulePath), { logger: false });
      }
      return strictBoot(
        name,
        modulePath,
        (directory) => loadExampleModule(join(directory, "src", "app.module.ts")),
        () => loadExampleModule(modulePath),
        (module, invokers) =>
          DenoAponiaFactory.create(module, {
            logger: false,
            strictCodegen: true,
            ...(invokers === undefined ? {} : { invokers }),
          }),
      );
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
  const loadModule = async (moduleFile: string, loggerFile: string): Promise<AponiaRootModule> => {
    const { createAppModule } = (await import(moduleFile)) as unknown as DevtoolsModuleFile;
    const { appLogger } = (await import(loggerFile)) as unknown as DevtoolsLoggerFile;
    return createAppModule({ devtools: { enabled: false, logger: appLogger } });
  };
  return Object.freeze({
    name: "devtools",
    platform: "elysia",
    boot: async (strict: boolean): Promise<BootableApplication> => {
      if (!strict) {
        return AponiaFactory.create(await loadModule(modulePath, loggerPath), {
          logger: false,
        });
      }
      return strictBoot(
        "devtools",
        modulePath,
        (directory) =>
          loadModule(join(directory, "src", "app.module.ts"), join(directory, "src", "logger.ts")),
        () => loadModule(modulePath, loggerPath),
        (module, invokers) =>
          AponiaFactory.create(module, {
            logger: false,
            strictCodegen: true,
            ...(invokers === undefined ? {} : { invokers }),
          }),
      );
    },
  });
}

/** Every example in `examples/`, one target per directory. */
export const EXAMPLE_STRICT_CODEGEN_TARGETS: readonly StrictCodegenTarget[] = Object.freeze([
  elysiaTarget("basic", "../examples/basic/src/app.module.ts"),
  honoTarget("cloudflare", "../examples/cloudflare/src/app.module.ts"),
  elysiaTarget("configuration", "../examples/configuration/src/app.module.ts"),
  denoTarget("deno", "../examples/deno/src/app.module.ts"),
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
  // The MCP endpoint's controller is created at runtime inside `@aponiajs/mcp`
  // (`createMcpController`), so no application source exists for the build to
  // generate an invoker for its `ALL /mcp` route — a generated invoker needs a
  // decorated handler in the project's own source. The check boots this target
  // with the contract's own explicit fallback, so the endpoint route falls back
  // to the decorated lowering (and the boot logs it), while every
  // application-authored route in the example still has to be generated. A
  // framework-owned invoker for the endpoint — a module-contributed invoker, or
  // a static endpoint controller — is the open fix; until one lands, a strict
  // boot without the fallback still refuses this example.
  elysiaTarget("mcp", "../examples/mcp/src/app.module.ts", { allowDecoratedFallback: true }),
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
