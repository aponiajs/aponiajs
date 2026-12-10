/**
 * The single pack script: dry-run packs every publishable package, and
 * with `--destination` writes the real tarballs for the publish workflows.
 *
 * The root manifest's `release:dry-run` used to be a shell loop with the
 * package list written out by hand, so adding a package meant editing two
 * lists and the loop silently drifted from the workspace. This script reads
 * the same list `verify-packaging.ts` reads — `listPublishablePackages` in
 * `scripts/packages.ts` — so the dry-run pack, the packaging checks, and
 * the publish steps all agree on which packages ship. The publish and
 * canary workflows pack through this script too, so a new package reaches
 * npm without editing a workflow.
 *
 * A real pack writes each package into `<destination>/<artifact directory>`,
 * the order-prefixed directory `publishArtifactDirectory` owns in
 * `scripts/packages.ts`: the publish steps glob the destination tree for
 * tarballs, and the shell sorts that glob lexicographically, so a
 * package's dependencies must sort before it. The destination is resolved
 * against the workspace root and passed to `bun pm pack` as an absolute
 * path: `bun pm pack` resolves a relative `--destination` against the
 * package directory, not the caller's working directory.
 *
 * Each package is packed with `bun pm pack`, which prints what the archive
 * would contain without writing a tarball in dry-run mode. A failure does
 * not stop the loop: every package is attempted, the failures are reported
 * together, and the process exits non-zero when any pack failed.
 */

import { join, resolve } from "node:path";

import {
  listPublishablePackages,
  publishArtifactDirectory,
  type WorkspacePackage,
} from "./packages.ts";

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
 *
 * Without a destination the pack is a dry run. With one, the tarball is
 * written into `<destination>/<artifact directory>`; the destination must
 * be absolute because `bun pm pack` resolves a relative `--destination`
 * against the package directory. A package with no artifact directory is
 * not publishable and fails loudly instead of being silently skipped.
 */
export function packCommand(
  root: string,
  workspacePackage: Pick<WorkspacePackage, "directory">,
  destination?: string,
): readonly string[] {
  if (destination === undefined) {
    return Object.freeze([
      "pm",
      "pack",
      "--cwd",
      join(root, "packages", workspacePackage.directory),
      "--dry-run",
    ]);
  }
  const artifactDirectory = publishArtifactDirectory(workspacePackage.directory);
  if (artifactDirectory === undefined) {
    throw new Error(
      `Package directory '${workspacePackage.directory}' has no publish artifact directory.`,
    );
  }
  return Object.freeze([
    "pm",
    "pack",
    "--cwd",
    join(root, "packages", workspacePackage.directory),
    "--destination",
    resolve(root, destination, artifactDirectory),
  ]);
}

export interface PackPackagesOptions {
  readonly root?: string;
  readonly run?: PackRunner;
  /** Writes real tarballs into `<destination>/<artifact directory>`; without it the pack is a dry run. */
  readonly destination?: string;
}

/**
 * Packs every publishable package under `root`, continuing past failures
 * so one broken package does not hide the rest.
 */
export async function packPackages(options: PackPackagesOptions = {}): Promise<PackResult> {
  const root = options.root ?? process.cwd();
  const run = options.run ?? defaultRun;

  const packages = await listPublishablePackages(root);
  const packed: string[] = [];
  const failures: PackFailure[] = [];

  for (const workspacePackage of packages) {
    const { exitCode, stdout, stderr } = await run(
      packCommand(root, workspacePackage, options.destination),
    );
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

export interface PackCommandOptions {
  /** Writes real tarballs into `<destination>/<artifact directory>`; without it the pack is a dry run. */
  readonly destination: string | undefined;
  /** Prints one publishable package name per line instead of packing. */
  readonly printNames: boolean;
}

export function parsePackArguments(argv: readonly string[]): PackCommandOptions {
  let destination: string | undefined;
  let printNames = false;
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
    if (argument === "--destination" || argument.startsWith("--destination=")) {
      destination = takeValue("--destination");
      if (destination.trim() === "") {
        throw new Error(`Invalid --destination value: it must not be blank.`);
      }
    } else if (argument === "--print-names") {
      printNames = true;
    } else {
      throw new Error(`Unknown pack argument: ${argument}.`);
    }
  }
  if (destination !== undefined && printNames) {
    throw new Error(`Cannot combine --destination with --print-names.`);
  }
  return Object.freeze({ destination, printNames });
}

/**
 * The `bun run scripts/pack.ts` entry: dry-run packs by default, writes
 * real tarballs with `--destination <dir>`, and prints the publishable
 * package names with `--print-names`. Returns the process exit code.
 */
export async function runPackCommandEntry(
  argv: readonly string[],
  options: PackPackagesOptions = {},
): Promise<number> {
  const parsed = parsePackArguments(argv);
  if (parsed.printNames) {
    const packages = await listPublishablePackages(options.root ?? process.cwd());
    for (const workspacePackage of packages) {
      console.log(workspacePackage.name);
    }
    return 0;
  }
  const result = await runPackEntry({ ...options, destination: parsed.destination });
  return result.failures.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await runPackCommandEntry(process.argv.slice(2));
}
