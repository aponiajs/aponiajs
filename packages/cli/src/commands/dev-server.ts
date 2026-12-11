import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { UpdateCheckReport } from "../interfaces/update-notifier.interface.ts";
import { formatCompilerIssue } from "../compiler/compiler-engine.ts";
import { watchCompiler } from "../compiler/compiler-watch.ts";
import { formatCliError } from "./cli-diagnostic.ts";
import { checkForUpdatesAndAdvisories, formatUpdateAdvisoryBanner } from "./update-notifier.ts";

/**
 * The argv `aponia dev` runs: Bun's watcher over the application entrypoint.
 *
 * @param entry - The entrypoint file, relative to the working directory.
 * @returns The command and its arguments.
 *
 * @internal
 */
export function devCommand(entry: string): readonly string[] {
  return ["bun", "--watch", entry];
}

/** Files that mark a directory as the root of the project an entry belongs to. */
const projectMarkers = ["aponia-cli.json", "aponia.json", "package.json"] as const;

/**
 * The project root the dev watch scans: the closest ancestor of the entry
 * that carries a project marker, or the entry's own directory when the entry
 * stands alone (a scratch file outside any project). Watching the working
 * directory instead would scan whatever directory the command happened to
 * start in — the whole framework checkout when run from the repository root.
 *
 * @internal
 */
export function resolveDevWatchRoot(entry: string, cwd: string = process.cwd()): string {
  const entryDirectory = dirname(resolve(cwd, entry));
  let directory = entryDirectory;
  for (;;) {
    if (projectMarkers.some((marker) => existsSync(join(directory, marker)))) {
      return directory;
    }
    const parent = dirname(directory);
    if (parent === directory) {
      return entryDirectory;
    }
    directory = parent;
  }
}

/** Options for {@link runDevServer}. */
export interface RunDevServerOptions {
  readonly updateCheck?: boolean;
  readonly checkUpdates?: () => Promise<UpdateCheckReport | undefined>;
  /**
   * Whether the compiler watches the project beside the server and reports
   * safety findings as files change. Defaults to `true`; `--no-check`
   * disables it. The watch is advisory: findings never stop the server.
   */
  readonly check?: boolean;
  /** The project root the compiler watches; the working directory when omitted. */
  readonly root?: string;
}

/**
 * Runs the entrypoint under Bun's watcher until it exits, while running a
 * non-blocking update and dangerous-patch advisory check in parallel.
 *
 * The child inherits the terminal, so the watcher's reload output and the
 * stop signal reach the streams the CLI was started with. The returned code is
 * the watcher's own.
 *
 * The compiler watches the project beside the server (unless `check` is
 * `false`): it reports the safety findings `aponia check` would report and
 * `aponia build` would refuse, re-analyzing a file the moment it changes,
 * and never stops the server for them.
 *
 * @param entry - The entrypoint file, relative to the working directory.
 * @param options - Optional dev server options.
 * @returns The child's exit code.
 *
 * @internal
 */
export async function runDevServer(
  entry: string,
  options: RunDevServerOptions = {},
): Promise<number> {
  const skipCheck =
    options.updateCheck === false ||
    process.env.CI === "true" ||
    process.env.APONIA_NO_UPDATE_CHECK === "1";

  const checkFn = options.checkUpdates ?? checkForUpdatesAndAdvisories;
  const checkPromise = skipCheck
    ? undefined
    : checkFn().then((report) => {
        if (report === undefined) {
          return;
        }
        const banner = formatUpdateAdvisoryBanner(report);
        if (banner !== undefined) {
          console.warn(banner);
        }
      });

  const compilerController = new AbortController();
  const compilerPromise =
    options.check === false
      ? undefined
      : watchCompiler({
          root: options.root ?? resolveDevWatchRoot(entry),
          signal: compilerController.signal,
          onResult: (result) => {
            if (result.issues.length === 0) {
              console.log(`aponia dev: ${result.filesChecked} files, no safety issues.`);
              return;
            }
            for (const issue of result.issues) {
              console.error(formatCompilerIssue(issue));
              console.error("");
            }
            console.error(
              `aponia dev: ${result.issues.length} safety issue${result.issues.length === 1 ? "" : "s"} in ${result.filesChecked} files.`,
            );
          },
        }).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          console.error(formatCliError(new Error(`the safety watch failed: ${message}`)));
        });

  const child = Bun.spawn([...devCommand(entry)], {
    stdio: ["inherit", "inherit", "inherit"],
  });

  const code = await child.exited;
  compilerController.abort();
  await compilerPromise;
  await checkPromise;
  return code;
}
