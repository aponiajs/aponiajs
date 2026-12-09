import { formatDiagnostic, type RustDiagnostic } from "@aponiajs/common";

/**
 * The rule codes `aponia check` reports. One code per safety rule; the code
 * is stable across releases so a diagnostic can be searched and suppressed.
 */
export type SafetyRuleCode = "APO-E101" | "APO-E102" | "APO-E103" | "APO-E104" | "APO-E105";

/**
 * One safety finding `aponia check` reports, with everything a rustc-style
 * diagnostic needs: the rule, the location, the source line, and the fix.
 */
export interface SafetyDiagnostic {
  /** The rule that fired, e.g. `APO-E101`. */
  readonly code: SafetyRuleCode;
  /** One line stating what is wrong. */
  readonly title: string;
  /** The source file, as the check was pointed at it. */
  readonly file: string;
  /** The 1-based line the finding points at. */
  readonly line: number;
  /** The 1-based column the finding points at. */
  readonly column: number;
  /** How many characters the underline spans from `column`; the rest of the line when omitted. */
  readonly length?: number;
  /** The source line at `line`, without its line ending. */
  readonly snippet: string;
  /** The fix, written as an instruction. */
  readonly help: string;
}

/**
 * Formats one safety diagnostic the way rustc formats one error: the code and
 * title, the `file:line:col` location, the source line with an underline, and
 * the `help:` line naming the fix.
 *
 * This is the shared formatter in `@aponiajs/common` now; the CLI renders
 * the same layout through it too.
 *
 * @param issue - The finding to render.
 * @returns The formatted diagnostic string.
 */
export function formatSafetyDiagnostic(issue: SafetyDiagnostic): string {
  return formatDiagnostic({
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
  });
}

/**
 * Context provided to format actionable dependency injection diagnostics.
 */
export interface DiagnosticContext {
  /** The token name that could not be resolved. */
  readonly token: string;
  /** The module attempting to resolve the token. */
  readonly requestingModule: string;
  /** The module declaring the token, if any module declares it. */
  readonly declaringModule?: string;
  /** Whether the declaring module is imported by the requesting module. */
  readonly isImported?: boolean;
  /** Whether the declaring module exports the token. */
  readonly isExported?: boolean;
}

/**
 * Builds the structured missing-provider diagnostic: the title naming the
 * token and the requesting module, the note diagnosing why the resolution
 * failed, and the help carrying the copy-paste quick fix.
 *
 * @param ctx - The diagnostic context describing the missing token and modules.
 * @returns The structured diagnostic, ready to render or to attach to an error.
 */
export function missingProviderDiagnostic(ctx: DiagnosticContext): RustDiagnostic {
  const title = `Cannot resolve dependency "${ctx.token}" in "${ctx.requestingModule}".`;

  if (ctx.declaringModule && ctx.isImported && !ctx.isExported) {
    return {
      severity: "error",
      code: "APO-E201",
      title,
      note: `"${ctx.token}" is declared in "${ctx.declaringModule}", and "${ctx.requestingModule}" imports "${ctx.declaringModule}", but "${ctx.declaringModule}" does not export "${ctx.token}".`,
      help:
        `Add "${ctx.token}" to the exports array in ${ctx.declaringModule}:\n` +
        `     @Module({\n` +
        `       providers: [${ctx.token}],\n` +
        `  +    exports: [${ctx.token}],\n` +
        `     })`,
    };
  }

  if (ctx.declaringModule && !ctx.isImported) {
    return {
      severity: "error",
      code: "APO-E201",
      title,
      note: `"${ctx.token}" is declared in "${ctx.declaringModule}", but "${ctx.requestingModule}" does not import "${ctx.declaringModule}".`,
      help:
        `Import "${ctx.declaringModule}" into "${ctx.requestingModule}":\n` +
        `     @Module({\n` +
        `  +    imports: [${ctx.declaringModule}],\n` +
        `     })`,
    };
  }

  return {
    severity: "error",
    code: "APO-E201",
    title,
    note: `Token "${ctx.token}" is not declared in any module in the dependency graph.`,
    help:
      `Provide "${ctx.token}" in "${ctx.requestingModule}":\n` +
      `     @Module({\n` +
      `  +    providers: [${ctx.token}],\n` +
      `     })`,
  };
}

/**
 * Formats a Rust-style actionable diagnostic for a missing provider error,
 * including the diagnosis and the copy-paste quick fix.
 *
 * @param ctx - The diagnostic context describing the missing token and modules.
 * @returns The formatted diagnostic message string.
 */
export function formatMissingProviderDiagnostic(ctx: DiagnosticContext): string {
  return formatDiagnostic(missingProviderDiagnostic(ctx));
}
