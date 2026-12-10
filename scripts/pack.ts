/**
 * The single pack script: dry-run packs every publishable package.
 *
 * The root manifest's `release:dry-run` used to be a shell loop with the
 * package list written out by hand, so adding a package meant editing two
 * lists and the loop silently drifted from the workspace. This script reads
 * the same list `verify-packaging.ts` reads — `listPublishablePackages` in
 * `scripts/packages.ts` — so the dry-run pack, the packaging checks, and
 * the publish steps all agree on which packages ship.
 *
 * Each package is packed with `bun pm pack --dry-run`, which prints what
 * the archive would contain without writing a tarball. A failure does not
 * stop the loop: every package is attempted, the failures are reported
 * together, and the process exits non-zero when any pack failed.
 */

import { join } from "node:path";

import { listPublishablePackages, type WorkspacePackage } from "./packages.ts";

export type PackRunner = (args: readonly string[]) => Promise<{
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}>;

export interface PackFailure {
  readonly packageName: string;
  readonly directory: string;
  readonly output: string;
}

export interface PackResult {
  readonly packed: readonly string[];
  readonly failures: readonly PackFailure[];
}

async function defaultRun(args: readonly string[]): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  const proc = Bun.spawn(["bun", ...args], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { exitCode: await proc.exited, stdout, stderr };
}

/**
 * The `bun pm pack` arguments for one package. Pure, so the guard spec can
 * pin the command shape without executing it. The path is absolute, so the
 * pack runs from any working directory.
 */
export function packCommand(
  root: string,
  workspacePackage: Pick<WorkspacePackage, "directory">,
): readonly string[] {
  return Object.freeze([
    "pm",
    "pack",
    "--cwd",
    join(root, "packages", workspacePackage.directory),
    "--dry-run",
  ]);
}

export interface PackPackagesOptions {
  readonly root?: string;
  readonly run?: PackRunner;
}

/**
 * Dry-run packs every publishable package under `root`, continuing past
 * failures so one broken package does not hide the rest.
 */
export async function packPackages(options: PackPackagesOptions = {}): Promise<PackResult> {
  const root = options.root ?? process.cwd();
  const run = options.run ?? defaultRun;

  const packages = await listPublishablePackages(root);
  const packed: string[] = [];
  const failures: PackFailure[] = [];

  for (const workspacePackage of packages) {
    const { exitCode, stdout, stderr } = await run(packCommand(root, workspacePackage));
    const output = [stdout, stderr].filter((part) => part.length > 0).join("\n");
    if (exitCode === 0) {
      packed.push(workspacePackage.name);
    } else {
      failures.push({
        packageName: workspacePackage.name,
        directory: workspacePackage.directory,
        output,
      });
    }
  }

  return { packed: Object.freeze(packed), failures: Object.freeze(failures) };
}

export async function runPackEntry(options: PackPackagesOptions = {}): Promise<PackResult> {
  const result = await packPackages(options);
  for (const name of result.packed) {
    console.log(`✓ ${name}`);
  }
  for (const failure of result.failures) {
    console.error(`✗ ${failure.packageName}:`);
    if (failure.output.length > 0) {
      console.error(failure.output);
    }
  }
  if (result.failures.length > 0) {
    console.error(`${result.failures.length} package(s) failed to pack.`);
  } else {
    console.log(`${result.packed.length} package(s) packed.`);
  }
  return result;
}

if (import.meta.main) {
  const result = await runPackEntry();
  process.exitCode = result.failures.length === 0 ? 0 : 1;
}
