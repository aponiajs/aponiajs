import {
  compileProject,
  formatCompilerIssue,
  type CompilerResult,
} from "../compiler/compiler-engine.ts";
import type { SafetyIssue } from "./safety-rules.ts";

/** What `aponia check` runs over. */
export interface SafetyCheckOptions {
  /** The project root to check; the current working directory when omitted. */
  readonly path?: string;
  /**
   * When `true`, any finding fails the check. Without it the check reports
   * its findings and still passes, so an existing project can adopt the
   * check before it is clean: the fail-closed form is the one CI runs.
   */
  readonly strictSafety?: boolean;
}

/** What `aponia check` found. */
export type SafetyCheckResult = CompilerResult;

/**
 * Runs the safety check over a project: its `src/` directory when it has
 * one, the directory itself otherwise.
 *
 * The check is one entry point of the compiler engine: it runs the same
 * analysis `aponia build` gates on and `aponia dev` watches with, so a
 * finding cannot pass here and fail there. It is read-only: it reads source
 * and reports findings, and writes nothing. A project whose decorators
 * contradict their documented signature fails with the plain `Error` the
 * build analysis raises for that file, because the same file would fail
 * `aponia build`.
 *
 * @param options - The project root and whether findings fail the check.
 * @returns Whether the check passes, how many files it read, and the findings.
 * @throws A plain `Error` when the path is not a directory.
 */
export async function runSafetyCheck(options: SafetyCheckOptions = {}): Promise<SafetyCheckResult> {
  return await compileProject({
    root: options.path,
    strictSafety: options.strictSafety,
  });
}

/**
 * Formats one safety finding the way rustc formats one error: the code and
 * title, the `file:line:col` location, the source line with an underline, and
 * the `help:` line naming the fix.
 *
 * The engine owns the layout; this is the entry point's name for it.
 *
 * @param issue - The finding to render.
 * @returns The formatted diagnostic string.
 */
export function formatSafetyIssue(issue: SafetyIssue): string {
  return formatCompilerIssue(issue);
}
