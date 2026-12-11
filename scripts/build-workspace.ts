/**
 * The workspace build: every package, then the facade, then the examples,
 * one at a time in dependency order.
 *
 * The root manifest's `build` used to be `bun run --workspaces build`,
 * which runs every workspace build in parallel with no dependency order.
 * Each package builds with `dts: true` and reads its workspace
 * dependencies' types from their `dist/index.d.mts` through
 * `node_modules`, so a package that started before its dependency
 * finished failed to resolve those types. A checkout with stale `dist`
 * output never saw it; a clean CI checkout failed at random packages.
 *
 * The dependency order already exists for publishing:
 * `publishArtifactDirectories` in `scripts/packages.ts` prefixes each
 * publishable package so a package's dependencies sort before it. This
 * script builds in that same order, then the private facade, then the
 * examples in directory order. The first failure stops the build:
 * everything after it would fail against missing dependency output and
 * hide the real error.
 */

import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  listWorkspacePackages,
  publishArtifactDirectory,
  type WorkspacePackage,
} from "./packages.ts";

/** One workspace directory to build, relative to the workspace root. */
export interface BuildTarget {
  readonly name: string;
  readonly directory: string;
}

export type BuildRunner = (target: BuildTarget, root: string) => Promise<number>;

async function defaultRun(target: BuildTarget, root: string): Promise<number> {
  const proc = Bun.spawn(["bun", "run", "build"], {
    cwd: join(root, target.directory),
    stdout: "inherit",
    stderr: "inherit",
  });
  return proc.exited;
}

/**
 * The build order for the workspace packages: publishable packages sorted
 * by their publish artifact directory, so dependencies build first, then
 * private packages such as the facade. Pure, so the guard spec can pin
 * the order without building. A publishable package with no artifact
 * directory fails loudly instead of building in an arbitrary position.
 */
export function packageBuildOrder(packages: readonly WorkspacePackage[]): readonly BuildTarget[] {
  const publishable = packages.filter((workspacePackage) => !workspacePackage.isPrivate);
  const privatePackages = packages.filter((workspacePackage) => workspacePackage.isPrivate);
  const ordered = publishable.toSorted((left, right) => {
    const leftDirectory = publishArtifactDirectory(left.directory);
    const rightDirectory = publishArtifactDirectory(right.directory);
    if (leftDirectory === undefined || rightDirectory === undefined) {
      const missing = leftDirectory === undefined ? left.directory : right.directory;
      throw new Error(`Package directory '${missing}' has no publish artifact directory.`);
    }
    return leftDirectory.localeCompare(rightDirectory);
  });
  return Object.freeze(
    [...ordered, ...privatePackages].map((workspacePackage) =>
      Object.freeze({
        name: workspacePackage.name,
        directory: join("packages", workspacePackage.directory),
      }),
    ),
  );
}

/** Example directories under `root`, in directory order. */
export async function listExampleTargets(root: string): Promise<readonly BuildTarget[]> {
  let entries: readonly { readonly name: string; readonly isDirectory: () => boolean }[];
  try {
    entries = await readdir(join(root, "examples"), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return Object.freeze([]);
    }
    throw error;
  }
  const targets: BuildTarget[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const manifest = (await Bun.file(
      resolve(root, "examples", entry.name, "package.json"),
    ).json()) as { readonly name?: unknown; readonly scripts?: Record<string, unknown> };
    if (typeof manifest.scripts?.["build"] !== "string") {
      continue;
    }
    targets.push(
      Object.freeze({
        name: typeof manifest.name === "string" ? manifest.name : entry.name,
        directory: join("examples", entry.name),
      }),
    );
  }
  return Object.freeze(
    targets.toSorted((left, right) => left.directory.localeCompare(right.directory)),
  );
}

export interface BuildWorkspaceOptions {
  readonly root?: string;
  readonly run?: BuildRunner;
}

export interface BuildWorkspaceResult {
  readonly built: readonly string[];
  readonly failed?: string;
}

/**
 * Builds every workspace target under `root` in dependency order,
 * stopping at the first failure.
 */
export async function buildWorkspace(
  options: BuildWorkspaceOptions = {},
): Promise<BuildWorkspaceResult> {
  const root = options.root ?? process.cwd();
  const run = options.run ?? defaultRun;

  const targets = [
    ...packageBuildOrder(await listWorkspacePackages(root)),
    ...(await listExampleTargets(root)),
  ];
  const built: string[] = [];

  for (const target of targets) {
    console.log(`Building ${target.name} (${target.directory})`);
    const exitCode = await run(target, root);
    if (exitCode !== 0) {
      return Object.freeze({ built: Object.freeze(built), failed: target.name });
    }
    built.push(target.name);
  }
  return Object.freeze({ built: Object.freeze(built) });
}

if (import.meta.main) {
  const result = await buildWorkspace();
  if (result.failed !== undefined) {
    console.error(`Build failed at ${result.failed} after ${result.built.length} packages.`);
    process.exit(1);
  }
  console.log(`Built ${result.built.length} workspace targets.`);
}
