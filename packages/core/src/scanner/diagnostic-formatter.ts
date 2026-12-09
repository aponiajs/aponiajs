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
 * The CLI's `aponia check` renders the same layout from its own copy of this
 * shape, because the CLI cannot depend on the runtime packages; keep the two
 * in step by hand.
 *
 * @param issue - The finding to render.
 * @returns The formatted diagnostic string.
 */
export function formatSafetyDiagnostic(issue: SafetyDiagnostic): string {
  const lineLabel = String(issue.line);
  const gutter = " ".repeat(lineLabel.length + 1);
  const span = issue.length ?? Math.max(1, issue.snippet.length - (issue.column - 1));
  const underline = `${" ".repeat(issue.column - 1)}${"^".repeat(Math.max(1, span))}`;
  return [
    `error[${issue.code}]: ${issue.title}`,
    `  --> ${issue.file}:${issue.line}:${issue.column}`,
    `${gutter}|`,
    `${lineLabel} | ${issue.snippet}`,
    `${gutter}| ${underline}`,
    `${gutter}|`,
    `${gutter}= help: ${issue.help}`,
  ].join("\n");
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
 * Formats a Rust-style actionable diagnostic for a missing provider error,
 * including a header, diagnosis, and copy-paste quick fix code snippet.
 *
 * @param ctx - The diagnostic context describing the missing token and modules.
 * @returns The formatted diagnostic message string.
 */
export function formatMissingProviderDiagnostic(ctx: DiagnosticContext): string {
  const header = `[Aponia DI Error] MISSING_PROVIDER: Cannot resolve dependency "${ctx.token}" in "${ctx.requestingModule}".\n`;

  if (ctx.declaringModule && ctx.isImported && !ctx.isExported) {
    return (
      header +
      `\nDiagnosis:\n  "${ctx.token}" is declared in "${ctx.declaringModule}", and "${ctx.requestingModule}" imports "${ctx.declaringModule}",\n` +
      `  but "${ctx.declaringModule}" does not export "${ctx.token}".\n\n` +
      `Quick Fix:\n  Add "${ctx.token}" to the exports array in ${ctx.declaringModule}:\n` +
      `     @Module({\n` +
      `       providers: [${ctx.token}],\n` +
      `  +    exports: [${ctx.token}],\n` +
      `     })`
    );
  }

  if (ctx.declaringModule && !ctx.isImported) {
    return (
      header +
      `\nDiagnosis:\n  "${ctx.token}" is declared in "${ctx.declaringModule}", but "${ctx.requestingModule}" does not import "${ctx.declaringModule}".\n\n` +
      `Quick Fix:\n  Import "${ctx.declaringModule}" into "${ctx.requestingModule}":\n` +
      `     @Module({\n` +
      `  +    imports: [${ctx.declaringModule}],\n` +
      `     })`
    );
  }

  return (
    header +
    `\nDiagnosis:\n  Token "${ctx.token}" is not declared in any module in the dependency graph.\n\n` +
    `Quick Fix:\n  Provide "${ctx.token}" in "${ctx.requestingModule}":\n` +
    `     @Module({\n` +
    `  +    providers: [${ctx.token}],\n` +
    `     })`
  );
}
