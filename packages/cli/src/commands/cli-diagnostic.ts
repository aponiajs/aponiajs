import {
  containsRenderedDiagnostic,
  formatAponiaError,
  formatDiagnostic,
  type AponiaError,
} from "@aponiajs/common";

/**
 * The CLI diagnostic codes. `APO-E300` is the generic CLI failure, `APO-E301`
 * a configuration problem (a missing or unusable project, configuration, or
 * library contract), and `APO-E302` a build that found nothing to generate.
 * The unsafe-code-generation refusal shares the framework's `APO-E206`.
 */
export type CliDiagnosticCode = "APO-E300" | "APO-E301" | "APO-E302";

/**
 * Builds a plain `Error` whose message is already a rendered diagnostic.
 *
 * The CLI throws plain `Error` for argument and generator mistakes, never
 * `AponiaError`; the message carries the rustc-style rendering, so
 * `runCli`'s catch-all prints it as-is instead of wrapping it a second time.
 * The color decision is read from stderr at the throw site, because the
 * catch-all prints to stderr in the same run.
 *
 * @param code - The CLI diagnostic code naming the failure kind.
 * @param title - One line stating what is wrong.
 * @param help - The fix, written as an instruction.
 * @returns The plain error to throw.
 */
export function cliDiagnosticError(code: CliDiagnosticCode, title: string, help: string): Error {
  return new Error(
    formatDiagnostic({ severity: "error", code, title, help }, { stream: "stderr" }),
  );
}

/**
 * Renders any failure `runCli` catches, as a diagnostic on stderr.
 *
 * A message that is already a rendered diagnostic passes through unchanged.
 * A framework error renders through its diagnostic code. Anything else
 * renders as the generic `APO-E300`, with the message's first line as the
 * title and any remaining lines as the note.
 *
 * @param error - The caught failure.
 * @returns The rendered diagnostic string.
 */
export function formatCliError(error: unknown): string {
  if (error instanceof Error && containsRenderedDiagnostic(error.message)) {
    return error.message;
  }
  if (
    error instanceof Error &&
    "code" in error &&
    typeof (error as { code: unknown }).code === "string"
  ) {
    return formatAponiaError(error as AponiaError, { stream: "stderr" });
  }
  const message = error instanceof Error ? error.message : String(error);
  const [title, ...rest] = message.split("\n");
  return formatDiagnostic(
    {
      severity: "error",
      code: "APO-E300",
      title: title ?? "The CLI failed.",
      ...(rest.length > 0 ? { note: rest.join("\n") } : {}),
      help: "Fix the reported problem and run the command again.",
    },
    { stream: "stderr" },
  );
}
