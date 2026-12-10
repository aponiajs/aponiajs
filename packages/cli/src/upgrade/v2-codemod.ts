import { join, relative } from "node:path";
import { rewriteCompilerImports } from "./compiler-imports.ts";
import { v2ManualSteps, type ManualStep } from "./manual-steps.ts";
import { rewriteRegisterCalls } from "./register-calls.ts";
import { rewriteVersionPromote } from "./version-promote.ts";

/**
 * The `aponia upgrade --to 2` codemod.
 *
 * After the dependency bump, it rewrites the v1 spellings v2 removed:
 * lifetime imports from `@aponiajs/compiler` move to
 * `@aponiajs/lifetimes`, `register`/`registerAsync` become
 * `forRoot`/`forRootAsync` on module receivers, and the `version:promote`
 * script becomes `version:patch`. The breaking changes no codemod can
 * apply are printed as a manual-steps report, never edited in place.
 *
 * The walk covers `**\/*.ts` under the project root, excluding
 * `node_modules` and `dist`, plus the root `package.json`. A dry run
 * reports the files without writing them.
 */

export interface V2CodemodChange {
  readonly kind: "UPDATE";
  readonly path: string;
}

export interface V2CodemodResult {
  readonly changes: readonly V2CodemodChange[];
  readonly manualSteps: readonly ManualStep[];
  readonly dryRun: boolean;
}

export interface V2CodemodOptions {
  readonly dryRun?: boolean;
}

const excludedDirectories: ReadonlySet<string> = new Set(["node_modules", "dist", ".git"]);

function isExcluded(path: string): boolean {
  return path.split("/").some((part) => excludedDirectories.has(part));
}

/**
 * Rewrites one TypeScript source with the v2 transforms.
 *
 * @returns The rewritten source, or the input unchanged when no transform applies.
 */
export function rewriteV2Source(source: string): {
  readonly source: string;
  readonly changed: boolean;
} {
  const imports = rewriteCompilerImports(source);
  const registers = rewriteRegisterCalls(imports.source);
  return { source: registers.source, changed: imports.changed || registers.changed };
}

export async function runV2Codemod(
  projectRoot: string,
  options: V2CodemodOptions = {},
): Promise<V2CodemodResult> {
  const dryRun = options.dryRun === true;
  const changes: V2CodemodChange[] = [];

  const glob = new Bun.Glob("**/*.ts");
  for await (const path of glob.scan({ cwd: projectRoot, absolute: true })) {
    const display = relative(projectRoot, path);
    if (isExcluded(display)) {
      continue;
    }
    const source = await Bun.file(path).text();
    const { source: rewritten, changed } = rewriteV2Source(source);
    if (!changed) {
      continue;
    }
    if (!dryRun) {
      await Bun.write(path, rewritten);
    }
    changes.push({ kind: "UPDATE", path: display });
  }

  const manifestPath = join(projectRoot, "package.json");
  const manifestFile = Bun.file(manifestPath);
  if (await manifestFile.exists()) {
    const manifest = await manifestFile.text();
    const { source: rewritten, changed } = rewriteVersionPromote(manifest);
    if (changed) {
      if (!dryRun) {
        await Bun.write(manifestPath, rewritten);
      }
      changes.push({ kind: "UPDATE", path: "package.json" });
    }
  }

  return { changes: Object.freeze(changes), manualSteps: v2ManualSteps, dryRun };
}
