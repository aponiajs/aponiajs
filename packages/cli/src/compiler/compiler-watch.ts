import { watch } from "node:fs";
import { join, relative } from "node:path";
import { CompilerEngine, compilerIgnore, type CompilerResult } from "./compiler-engine.ts";

/**
 * The dev entry point's watch loop: the compiler engine kept alive over a
 * project, re-analyzing a file the moment it changes and reporting only when
 * the findings change.
 *
 * The loop is advisory: it prints findings while the application runs under
 * `bun --watch` beside it and never stops the server. A finding here is the
 * same finding `aponia check` reports and `aponia build` refuses under
 * strict safety, because all three run the one engine.
 */

/** What the watch loop reads and reports. */
export interface CompilerWatchOptions {
  /** The project root to watch; the current working directory when omitted. */
  readonly root?: string;
  /** The directory to watch; `<root>/src` when it exists, the root itself otherwise. */
  readonly sourceRoot?: string;
  /** Glob patterns the watch skips; the compiler's ignore list when omitted. */
  readonly ignore?: readonly string[];
  /** Called with the initial result, then again whenever the findings change. */
  readonly onResult?: (result: CompilerResult) => void;
  /** Aborting stops the watch and resolves the returned promise. */
  readonly signal?: AbortSignal;
  /** Quiet time after the last change before re-analyzing; defaults to 150 ms. */
  readonly debounceMs?: number;
}

/**
 * Watches a project with the incremental compiler engine until the signal
 * aborts.
 *
 * The initial result reports first, so a developer sees the project's state
 * before touching a file. A change re-analyzes only what it can affect (the
 * changed file, plus every file when the project's `@Validation()` model set
 * moved), and the callback runs only when the findings actually changed, so
 * saving a file that fixes nothing prints nothing twice.
 *
 * @param options - The project root, ignore list, callback, signal, and debounce.
 * @returns A promise that resolves when the signal aborts.
 */
export async function watchCompiler(options: CompilerWatchOptions = {}): Promise<void> {
  const engine = await CompilerEngine.create({
    root: options.root,
    sourceRoot: options.sourceRoot,
    ignore: options.ignore,
  });
  const onResult = options.onResult ?? ((): void => {});
  const debounceMs = options.debounceMs ?? 150;
  const ignore = options.ignore ?? compilerIgnore;
  const ignoreMatchers = ignore.map((entry) => new Bun.Glob(entry));
  const isIgnored = (file: string): boolean =>
    ignoreMatchers.some((matcher) => matcher.match(file));

  let lastSignature = signatureOf(engine.result());
  onResult(engine.result());

  const pending = new Set<string>();
  let timer: Timer | undefined;
  const flush = async (): Promise<void> => {
    timer = undefined;
    const changed = [...pending].sort();
    pending.clear();
    for (const file of changed) {
      const absolute = join(engine.sourceRoot, file);
      try {
        const source = await Bun.file(absolute).text();
        engine.updateFile(relative(engine.root, absolute), source);
      } catch {
        engine.removeFile(relative(engine.root, absolute));
      }
    }
    const result = engine.result();
    const signature = signatureOf(result);
    if (signature !== lastSignature) {
      lastSignature = signature;
      onResult(result);
    }
  };
  const schedule = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => void flush(), debounceMs);
  };

  const watcher = watch(engine.sourceRoot, { recursive: true }, (_event, filename) => {
    if (typeof filename !== "string" || !filename.endsWith(".ts")) {
      return;
    }
    if (isIgnored(filename)) {
      return;
    }
    pending.add(filename);
    schedule();
  });

  if (options.signal === undefined) {
    return await new Promise<void>((resolvePromise) => {
      watcher.on("close", () => resolvePromise());
    });
  }
  const signal = options.signal;
  if (signal.aborted) {
    watcher.close();
    return;
  }
  await new Promise<void>((resolvePromise) => {
    const stop = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      watcher.close();
      resolvePromise();
    };
    signal.addEventListener("abort", stop, { once: true });
    watcher.on("close", () => resolvePromise());
  });
}

/** One line per finding plus the file count, so a change that adds or drops a file reports even when it adds no finding. */
function signatureOf(result: CompilerResult): string {
  const issues = result.issues
    .map((issue) => `${issue.code}@${issue.file}:${issue.line}:${issue.column}:${issue.title}`)
    .join("\n");
  return `${result.filesChecked}\n${issues}`;
}
