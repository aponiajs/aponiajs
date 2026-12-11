import { existsSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { formatDiagnostic, type DiagnosticRenderOptions } from "@aponiajs/common";
import { Project } from "ts-morph";
import { scanSourceFiles } from "../generation/file-scanner.ts";
import {
  analyzeSafetyFileInProject,
  analyzeSafetySources,
  collectValidationModels,
  type SafetyIssue,
  type SafetySource,
} from "../check/safety-rules.ts";

/**
 * The one compiler engine the three entry points share: `aponia dev` (watch,
 * incremental), `aponia build` (strict gate, emits descriptors/invokers), and
 * `aponia check` (standalone audit).
 *
 * One engine, not three tools: the rules (`APO-E101`–`APO-E105`), the
 * diagnostic layout (`error[APO-E###]`, `file:line:col`, snippet, `help:`),
 * and the source discovery are defined here exactly once. The entry points
 * differ only in when they run it and what a finding does: dev reports while
 * coding, build fails the build under `--strict-safety` (the default), check
 * reports and exits non-zero under `--strict-safety`.
 *
 * The one-shot path (`compileProject`) builds a fresh in-memory project per
 * call. The incremental path (`CompilerEngine`) keeps one project alive and
 * re-analyzes only what a change can affect: a changed file's own rules
 * always, and every file's `APO-E104` only when the project's `@Validation()`
 * model set changed, because that rule is the one rule that reads another
 * file's declarations.
 */

/** What a compiler run reads and how it judges its findings. */
export interface CompilerOptions {
  /** The project root to compile; the current working directory when omitted. */
  readonly root?: string;
  /**
   * The directory to scan; `<root>/src` when it exists, the root itself
   * otherwise. The build passes its configured source root here.
   */
  readonly sourceRoot?: string;
  /** Glob patterns the scan skips; the check's ignore list when omitted. */
  readonly ignore?: readonly string[];
  /**
   * When `true`, any finding fails the run. Dev never sets it: a finding
   * during development is feedback, not a failed server. The build sets it
   * by default; the check sets it only with `--strict-safety`.
   */
  readonly strictSafety?: boolean;
}

/** What one compiler run found. */
export interface CompilerResult {
  /** Whether the run passes: no findings under strict safety, always otherwise. */
  readonly ok: boolean;
  /** How many source files the run read. */
  readonly filesChecked: number;
  /** The findings, in file order and source order within a file. */
  readonly issues: readonly SafetyIssue[];
}

/** Source files a compiler run never reads: tests, generated modules, and build output. */
export const compilerIgnore = [
  "**/*.spec.ts",
  "**/*.e2e-spec.ts",
  "**/*.conformance.ts",
  "**/*.test.ts",
  "**/*.generated.ts",
  "**/*.d.ts",
  "**/node_modules/**",
  "**/dist/**",
  "**/coverage/**",
] as const;

/**
 * Compiles a project once: scans its sources, runs the safety rules, and
 * returns the findings. The check and the build both run through here, so a
 * rule cannot pass one entry point and fail another.
 *
 * @param options - The project root, source root, ignore list, and strict flag.
 * @returns Whether the run passes, how many files it read, and the findings.
 * @throws A plain `Error` when the root is not a directory.
 */
export async function compileProject(options: CompilerOptions = {}): Promise<CompilerResult> {
  const root = resolve(options.root ?? process.cwd());
  assertDirectory(root, options.root);
  const sourceRoot =
    options.sourceRoot ?? (existsSync(join(root, "src")) ? join(root, "src") : root);
  const sources = await readSources(root, sourceRoot, options.ignore ?? compilerIgnore);
  const issues = analyzeSafetySources(sources);
  return toResult(issues, sources.length, options.strictSafety === true);
}

/**
 * Formats one compiler finding the way rustc formats one error: the code and
 * title, the `file:line:col` location, the source line with an underline, and
 * the `help:` line naming the fix.
 *
 * This is the shared formatter in `@aponiajs/common` now: the same layout
 * `formatSafetyDiagnostic` in `@aponiajs/core` renders, from the one module.
 *
 * @param issue - The finding to render.
 * @param options - Whether to colorize the output; stderr when the finding
 *   is printed to stderr.
 * @returns The formatted diagnostic string.
 */
export function formatCompilerIssue(
  issue: SafetyIssue,
  options: DiagnosticRenderOptions = {},
): string {
  return formatDiagnostic(
    {
      severity: "error",
      code: issue.code,
      title: issue.title,
      location: {
        file: issue.file,
        line: issue.line,
        column: issue.column,
        ...(issue.length === undefined ? {} : { length: issue.length }),
      },
      snippet: issue.snippet,
      help: issue.help,
    },
    options,
  );
}

/** One file the incremental engine tracks: its text, its models, its findings. */
interface TrackedFile {
  readonly source: string;
  readonly models: ReadonlySet<string>;
  readonly issues: readonly SafetyIssue[];
}

/**
 * The incremental compiler: one in-memory project kept alive across edits,
 * so a watch mode re-analyzes only what a change can affect instead of
 * rebuilding the project on every keystroke.
 *
 * A change to a file re-runs that file's rules. The `@Validation()` model
 * set is the one project-wide fact: when a change adds or removes a model
 * name, every file is re-analyzed, because `APO-E104` in a controller file
 * can flip on a model declared in another file. When the set is unchanged,
 * no other file's findings can change.
 */
export class CompilerEngine {
  readonly #project = new Project({ useInMemoryFileSystem: true });
  readonly #entries = new Map<string, TrackedFile>();
  #models: ReadonlySet<string> = new Set();
  readonly #root: string;
  readonly #sourceRoot: string;
  readonly #strictSafety: boolean;

  private constructor(root: string, sourceRoot: string, strictSafety: boolean) {
    this.#root = root;
    this.#sourceRoot = sourceRoot;
    this.#strictSafety = strictSafety;
  }

  /** The project root this engine compiles. */
  get root(): string {
    return this.#root;
  }

  /** The directory this engine scans. */
  get sourceRoot(): string {
    return this.#sourceRoot;
  }

  /**
   * Builds an engine over a project: scans and reads every source once, then
   * runs the initial analysis.
   *
   * @param options - The project root, source root, ignore list, and strict flag.
   * @returns The engine, ready to check and to watch.
   * @throws A plain `Error` when the root is not a directory.
   */
  static async create(options: CompilerOptions = {}): Promise<CompilerEngine> {
    const root = resolve(options.root ?? process.cwd());
    assertDirectory(root, options.root);
    const sourceRoot =
      options.sourceRoot ?? (existsSync(join(root, "src")) ? join(root, "src") : root);
    const engine = new CompilerEngine(root, sourceRoot, options.strictSafety === true);
    const sources = await readSources(root, sourceRoot, options.ignore ?? compilerIgnore);
    for (const { file, source } of sources) {
      engine.#entries.set(file, {
        source,
        models: collectValidationModels(source, file),
        issues: [],
      });
    }
    engine.#models = unionModels(engine.#entries);
    for (const [file, entry] of engine.#entries) {
      engine.#entries.set(file, {
        ...entry,
        issues: analyzeSafetyFileInProject(engine.#project, file, entry.source, engine.#models),
      });
    }
    return engine;
  }

  /** Re-analyzes every tracked file from the in-memory project and returns the findings. */
  check(): CompilerResult {
    for (const [file, entry] of this.#entries) {
      this.#entries.set(file, {
        ...entry,
        issues: analyzeSafetyFileInProject(this.#project, file, entry.source, this.#models),
      });
    }
    return this.#result();
  }

  /**
   * Re-analyzes after one file changed (or was added): the file's own rules
   * always, every file's rules only when the change moved the project's
   * `@Validation()` model set.
   *
   * @param file - The file's path, relative to the project root.
   * @param source - The file's new text.
   * @returns The findings after the change.
   */
  updateFile(file: string, source: string): CompilerResult {
    const models = collectValidationModels(source, file);
    this.#entries.set(file, { source, models, issues: [] });
    return this.#reanalyzeAfterChange(file);
  }

  /**
   * Re-analyzes after one file was removed: no other file is re-analyzed
   * unless the removal moved the project's `@Validation()` model set.
   *
   * @param file - The file's path, relative to the project root.
   * @returns The findings after the removal.
   */
  removeFile(file: string): CompilerResult {
    if (!this.#entries.has(file)) {
      return this.#result();
    }
    const sourceFile = this.#project.getSourceFile(file);
    if (sourceFile !== undefined) {
      this.#project.removeSourceFile(sourceFile);
    }
    this.#entries.delete(file);
    const models = unionModels(this.#entries);
    if (setsEqual(models, this.#models)) {
      return this.#result();
    }
    this.#models = models;
    return this.#reanalyzeAll();
  }

  /** The findings as they stand, without re-analyzing anything. */
  result(): CompilerResult {
    return this.#result();
  }

  #reanalyzeAfterChange(changedFile: string): CompilerResult {
    const models = unionModels(this.#entries);
    if (setsEqual(models, this.#models)) {
      const entry = this.#entries.get(changedFile);
      if (entry !== undefined) {
        this.#entries.set(changedFile, {
          ...entry,
          issues: analyzeSafetyFileInProject(this.#project, changedFile, entry.source, models),
        });
      }
      return this.#result();
    }
    this.#models = models;
    return this.#reanalyzeAll();
  }

  #reanalyzeAll(): CompilerResult {
    for (const [file, entry] of this.#entries) {
      this.#entries.set(file, {
        ...entry,
        issues: analyzeSafetyFileInProject(this.#project, file, entry.source, this.#models),
      });
    }
    return this.#result();
  }

  #result(): CompilerResult {
    const issues = [...this.#entries.values()].flatMap((entry) => entry.issues);
    return toResult(issues, this.#entries.size, this.#strictSafety);
  }
}

/** The `@Validation()` model names every tracked file declares, as one union set. */
function unionModels(entries: ReadonlyMap<string, TrackedFile>): ReadonlySet<string> {
  const models = new Set<string>();
  for (const entry of entries.values()) {
    for (const model of entry.models) {
      models.add(model);
    }
  }
  return models;
}

/** Whether two model sets name the same models. */
function setsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) {
    return false;
  }
  for (const model of left) {
    if (!right.has(model)) {
      return false;
    }
  }
  return true;
}

function assertDirectory(root: string, given: string | undefined): void {
  let isDirectory = false;
  try {
    isDirectory = statSync(root).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) {
    throw new Error(`Cannot compile "${given ?? root}": it is not a directory.`);
  }
}

async function readSources(
  root: string,
  sourceRoot: string,
  ignore: readonly string[],
): Promise<readonly SafetySource[]> {
  const files = await scanSourceFiles("**/*.ts", sourceRoot, [...ignore]);
  const sources: SafetySource[] = [];
  for (const file of files.toSorted()) {
    sources.push({ file: relative(root, file), source: await Bun.file(file).text() });
  }
  return sources;
}

function toResult(
  issues: readonly SafetyIssue[],
  filesChecked: number,
  strictSafety: boolean,
): CompilerResult {
  return Object.freeze({
    ok: !strictSafety || issues.length === 0,
    filesChecked,
    issues,
  });
}
