/**
 * Verifies every publishable package with publint and Are The Types Wrong
 * (attw) over the artifact a consumer actually installs.
 *
 * `vp pack` regenerates each manifest's `exports` map, so a hand-written
 * `types` condition is not proof the published package resolves its types:
 * the proof is running the two tools that resolve a package the way a
 * consumer's toolchain does. publint checks the manifest, the `files`
 * list, and that every export target exists; attw packs the tarball and
 * resolves its entry points under the `esm-only` profile. The workspace
 * ships ESM-only packages (`type: module`, `.mjs` entry points), so the
 * default attw profile fails every package on `node10` by design and the
 * `node16` profile still fails on the `require()`-resolves-to-ESM case:
 * a `require()` call cannot resolve an ESM entry point. The `esm-only`
 * profile checks the resolution a consumer actually gets — ESM and
 * bundler — and ignores the CJS resolutions the packages do not offer.
 *
 * The script packs each package with `bun pm pack` (the tarball is deleted
 * afterwards), then runs `publint` against the package directory and
 * `attw --pack` against the tarball. A package with no `.` export
 * (`create-aponia`, which ships only a bin) gets publint only,
 * because attw has no entry point to resolve there.
 *
 * Run it after `bun run build`: the checks read the built `dist/` output.
 * The CI packaging job runs it after the build step.
 *
 * The tools are invoked through `bun x`, the built-in equivalent of
 * `bunx`, because a minimal Bun install does not put `bunx` on PATH.
 */

import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { listPublishablePackages, type WorkspacePackage } from "./packages.ts";

export type CommandRunner = (args: readonly string[]) => Promise<{
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}>;

export interface PackagingCheck {
  readonly packageName: string;
  readonly directory: string;
  readonly tool: "publint" | "attw";
  readonly args: readonly string[];
}

export interface PackagingCheckResult extends PackagingCheck {
  readonly exitCode: number;
  readonly output: string;
}

export interface PackagingFailure {
  readonly packageName: string;
  readonly directory: string;
  readonly reason: string;
}

export interface VerifyPackagingResult {
  readonly checked: number;
  readonly skippedAttw: readonly string[];
  readonly failures: readonly (PackagingCheckResult | PackagingFailure)[];
}

async function defaultRun(args: readonly string[]): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  const proc = Bun.spawn(["bun", "x", ...args], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { exitCode: await proc.exited, stdout, stderr };
}

async function defaultExists(path: string): Promise<boolean> {
  return Bun.file(path).exists();
}

/**
 * Packs one package with `bun pm pack` and returns the tarball path. The
 * tarball name is read back from the directory rather than constructed,
 * because the scoped-name spelling is the packer's business, not this
 * script's. The caller deletes the tarball when the checks are done.
 */
async function defaultPack(packageDirectory: string): Promise<string> {
  const before = new Set(await readdir(packageDirectory));
  const proc = Bun.spawn(["bun", "pm", "pack", "--cwd", packageDirectory], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr = await new Response(proc.stderr).text();
  await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) {
    throw new Error(`bun pm pack failed for ${packageDirectory}: ${stderr.trim()}`);
  }
  const created = (await readdir(packageDirectory)).filter(
    (name) => name.endsWith(".tgz") && !before.has(name),
  );
  if (created.length !== 1) {
    throw new Error(`bun pm pack produced ${created.length} tarballs for ${packageDirectory}.`);
  }
  return join(packageDirectory, created[0] as string);
}

async function defaultRemove(path: string): Promise<void> {
  await rm(path, { force: true });
}

/**
 * Reads the `.` export target out of a manifest. A package with no `.`
 * export has no entry point for attw to resolve.
 */
export function readEntryTarget(manifest: { readonly exports?: unknown }): string | undefined {
  const exportsMap = manifest.exports;
  if (typeof exportsMap !== "object" || exportsMap === null) {
    return undefined;
  }
  const entry = (exportsMap as Record<string, unknown>)["."];
  if (typeof entry === "string") {
    return entry;
  }
  if (typeof entry === "object" && entry !== null) {
    const target = (entry as Record<string, unknown>).default;
    return typeof target === "string" ? target : undefined;
  }
  return undefined;
}

/**
 * The checks for one package: publint against the directory, attw against
 * the packed tarball when the package has an entry point. Pure, so the
 * guard spec can pin the command shapes without executing either tool.
 */
export function packagingCheckCommands(
  workspacePackage: Pick<WorkspacePackage, "directory" | "name">,
  tarball: string | undefined,
): readonly PackagingCheck[] {
  const checks: PackagingCheck[] = [
    {
      packageName: workspacePackage.name,
      directory: workspacePackage.directory,
      tool: "publint",
      args: ["publint", "--strict", join("packages", workspacePackage.directory)],
    },
  ];
  if (tarball !== undefined) {
    checks.push({
      packageName: workspacePackage.name,
      directory: workspacePackage.directory,
      tool: "attw",
      args: ["attw", "--pack", "--profile", "esm-only", tarball],
    });
  }
  return checks;
}

export async function runPackagingChecks(
  checks: readonly PackagingCheck[],
  run: CommandRunner,
): Promise<readonly PackagingCheckResult[]> {
  const results: PackagingCheckResult[] = [];
  for (const check of checks) {
    const { exitCode, stdout, stderr } = await run(check.args);
    results.push({
      ...check,
      exitCode,
      output: [stdout, stderr].filter((part) => part.length > 0).join("\n"),
    });
  }
  return results;
}

export interface VerifyPackagingOptions {
  readonly root?: string;
  readonly run?: CommandRunner;
  readonly exists?: (path: string) => Promise<boolean>;
  readonly pack?: (packageDirectory: string) => Promise<string>;
  readonly remove?: (path: string) => Promise<void>;
}

export async function verifyPackaging(
  options: VerifyPackagingOptions = {},
): Promise<VerifyPackagingResult> {
  const root = options.root ?? process.cwd();
  const run = options.run ?? defaultRun;
  const exists = options.exists ?? defaultExists;
  const pack = options.pack ?? defaultPack;
  const remove = options.remove ?? defaultRemove;

  const packages = await listPublishablePackages(root);
  const failures: (PackagingCheckResult | PackagingFailure)[] = [];
  const skippedAttw: string[] = [];
  let checked = 0;

  for (const workspacePackage of packages) {
    const packageDirectory = join(root, "packages", workspacePackage.directory);
    const manifest = (await Bun.file(join(packageDirectory, "package.json")).json()) as {
      readonly exports?: unknown;
    };
    const entryTarget = readEntryTarget(manifest);

    if (entryTarget !== undefined) {
      const builtEntry = join(packageDirectory, entryTarget);
      if (!(await exists(builtEntry))) {
        failures.push({
          packageName: workspacePackage.name,
          directory: workspacePackage.directory,
          reason: `Built entry ${entryTarget} is missing; run bun run build first.`,
        });
        continue;
      }
    } else {
      skippedAttw.push(workspacePackage.name);
    }

    const tarball = entryTarget === undefined ? undefined : await pack(packageDirectory);
    try {
      const checks = packagingCheckCommands(workspacePackage, tarball);
      const results = await runPackagingChecks(checks, run);
      checked += results.length;
      for (const result of results) {
        if (result.exitCode !== 0) {
          failures.push(result);
        }
      }
    } finally {
      if (tarball !== undefined) {
        await remove(tarball);
      }
    }
  }

  return { checked, skippedAttw, failures };
}

export async function main(): Promise<VerifyPackagingResult> {
  const result = await verifyPackaging();
  for (const name of result.skippedAttw) {
    console.log(`- ${name}: attw skipped (no "." export)`);
  }
  if (result.failures.length > 0) {
    for (const failure of result.failures) {
      if ("reason" in failure) {
        console.error(`✗ ${failure.packageName}: ${failure.reason}`);
      } else {
        console.error(`✗ ${failure.packageName} (${failure.tool}, exit ${failure.exitCode}):`);
        console.error(failure.output);
      }
    }
    console.error(`${result.failures.length} packaging check(s) failed.`);
  } else {
    console.log(`✓ ${result.checked} packaging check(s) passed.`);
  }
  return result;
}

if (import.meta.main) {
  const result = await main();
  process.exitCode = result.failures.length === 0 ? 0 : 1;
}
