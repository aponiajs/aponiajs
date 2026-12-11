import { AponiaError } from "../exceptions/aponia-error.ts";
import type { AponiaErrorCode } from "../exceptions/aponia-error.interface.ts";

/**
 * The diagnostic codes every surface renders. One code per failure kind, so a
 * diagnostic can be searched and suppressed; the code is stable across
 * releases.
 *
 * - `APO-E101`–`APO-E105` are the `aponia check` safety rules.
 * - `APO-E200` is the generic fallback for a framework failure with no
 *   specific code below.
 * - `APO-E201`–`APO-E221` are framework failures: boot, dependency
 *   injection, configuration, and request-time resolution.
 * - `APO-E300`–`APO-E302` are CLI failures: a generic failure, a
 *   configuration problem, and a build that found nothing to generate.
 * - `APO-W101`–`APO-W105` are warnings: deprecated configuration, a
 *   deprecated provider scope, a security advisory, and a package update.
 */
export type DiagnosticCode =
  | "APO-E101"
  | "APO-E102"
  | "APO-E103"
  | "APO-E104"
  | "APO-E105"
  | "APO-E200"
  | "APO-E201"
  | "APO-E202"
  | "APO-E203"
  | "APO-E204"
  | "APO-E205"
  | "APO-E206"
  | "APO-E207"
  | "APO-E208"
  | "APO-E209"
  | "APO-E210"
  | "APO-E211"
  | "APO-E212"
  | "APO-E213"
  | "APO-E214"
  | "APO-E215"
  | "APO-E216"
  | "APO-E217"
  | "APO-E218"
  | "APO-E219"
  | "APO-E220"
  | "APO-E221"
  | "APO-E300"
  | "APO-E301"
  | "APO-E302"
  | "APO-W101"
  | "APO-W102"
  | "APO-W103"
  | "APO-W104"
  | "APO-W105";

/** The severity a diagnostic carries: an error or a warning. */
export type DiagnosticSeverity = "error" | "warning";

/** The source location a diagnostic points at, when it has one. */
export interface DiagnosticLocation {
  /** The source file, as the diagnostic was pointed at it. */
  readonly file: string;
  /** The 1-based line the diagnostic points at. */
  readonly line: number;
  /** The 1-based column the diagnostic points at. */
  readonly column: number;
  /** How many characters the underline spans from `column`; the rest of the line when omitted. */
  readonly length?: number;
}

/**
 * One diagnostic, in structured form. The rendered text
 * {@link formatDiagnostic} produces is a view over this value, not the only
 * form: machine consumers read the code, location, and help from here.
 *
 * A diagnostic with no location renders the code, title, note, and help
 * without a snippet; a location is never invented for one.
 */
export interface RustDiagnostic {
  /** Whether the diagnostic is an error or a warning. */
  readonly severity: DiagnosticSeverity;
  /** The code naming the failure kind, e.g. `APO-E201`. */
  readonly code: DiagnosticCode;
  /** One line stating what is wrong. */
  readonly title: string;
  /** The source location, when the failure points at source. */
  readonly location?: DiagnosticLocation;
  /** The source line at `location.line`, without its line ending. */
  readonly snippet?: string;
  /** Extra context: why the failure happened. Rendered before the help. */
  readonly note?: string;
  /** The fix, written as an instruction. May span lines; a diff stays a diff. */
  readonly help?: string;
}

/** Options for {@link formatDiagnostic} and the `format*` helpers. */
export interface DiagnosticRenderOptions {
  /**
   * Whether to colorize the output. Defaults to color when the output is a
   * terminal and neither `CI` nor `NO_COLOR` is set; an explicit value wins.
   */
  readonly color?: boolean;
  /**
   * The stream the color decision reads the terminal state from: `stdout`
   * by default, `stderr` for output that only ever reaches stderr.
   */
  readonly stream?: "stdout" | "stderr";
}

/** The ANSI sequences the colored rendering uses; plain text otherwise. */
const ansi = {
  boldRed: "\u001b[1;31m",
  boldYellow: "\u001b[1;33m",
  bold: "\u001b[1m",
  reset: "\u001b[0m",
} as const;

/**
 * Whether diagnostics render with color under these options.
 *
 * An explicit `color` wins. Otherwise color is on only when stdout is a
 * terminal and neither `CI` nor `NO_COLOR` is set, so piped output and CI
 * logs stay plain text.
 */
export function shouldColorDiagnostics(options: DiagnosticRenderOptions = {}): boolean {
  if (options.color !== undefined) {
    return options.color;
  }
  const process_ = (
    globalThis as {
      readonly process?: {
        readonly env: Readonly<Record<string, string | undefined>>;
        readonly stdout?: { readonly isTTY?: boolean };
        readonly stderr?: { readonly isTTY?: boolean };
      };
    }
  ).process;
  if (process_ === undefined) {
    return false;
  }
  if (process_.env.CI !== undefined || process_.env.NO_COLOR !== undefined) {
    return false;
  }
  const stream = options.stream === "stderr" ? process_.stderr : process_.stdout;
  return stream?.isTTY === true;
}

/**
 * Formats one diagnostic the way rustc formats one error: the code and
 * title, the `file:line:col` location when it has one, the source line with
 * an underline, and the `note:`/`help:` lines naming the cause and the fix.
 *
 * This is the one formatter every surface renders through: the compiler's
 * safety diagnostics, boot and dependency-injection failures, CLI errors,
 * and the request-time failures the log reports. A diagnostic with no
 * location renders without the snippet block, never with an invented
 * `file:line`.
 *
 * @param diagnostic - The structured diagnostic to render.
 * @param options - Whether to colorize the output.
 * @returns The formatted diagnostic string.
 *
 * @example
 * ```ts
 * formatDiagnostic({
 *   severity: "error",
 *   code: "APO-E201",
 *   title: 'Cannot resolve dependency "UsersService" in "OrdersModule"',
 *   help: 'Add "UsersService" to the exports array in UsersModule.',
 * });
 * // error[APO-E201]: Cannot resolve dependency "UsersService" in "OrdersModule"
 * //   = help: Add "UsersService" to the exports array in UsersModule.
 * ```
 */
export function formatDiagnostic(
  diagnostic: RustDiagnostic,
  options: DiagnosticRenderOptions = {},
): string {
  const color = shouldColorDiagnostics(options);
  const keyword = diagnostic.severity === "error" ? "error" : "warning";
  const keywordText = color
    ? `${diagnostic.severity === "error" ? ansi.boldRed : ansi.boldYellow}${keyword}${ansi.reset}`
    : keyword;
  const lines: string[] = [`${keywordText}[${diagnostic.code}]: ${diagnostic.title}`];

  const location = diagnostic.location;
  // The gutter the `help:`/`note:` lines align to: the line-number gutter
  // when a location is shown, two spaces when there is none.
  const indent = location === undefined ? "  " : " ".repeat(String(location.line).length + 1);

  if (location !== undefined) {
    lines.push(`  --> ${location.file}:${location.line}:${location.column}`);
    const gutter = indent;
    lines.push(`${gutter}|`);
    if (diagnostic.snippet !== undefined) {
      lines.push(`${location.line} | ${diagnostic.snippet}`);
      const span =
        location.length ?? Math.max(1, diagnostic.snippet.length - (location.column - 1));
      const carets = `${" ".repeat(location.column - 1)}${"^".repeat(Math.max(1, span))}`;
      lines.push(`${gutter}| ${color ? colorizeCarets(carets, diagnostic.severity) : carets}`);
      lines.push(`${gutter}|`);
    }
  }

  if (diagnostic.note !== undefined) {
    lines.push(...renderLabeledLines(indent, "note", diagnostic.note, color));
  }
  if (diagnostic.help !== undefined) {
    lines.push(...renderLabeledLines(indent, "help", diagnostic.help, color));
  }
  return lines.join("\n");
}

/** Renders one `= note:`/`= help:` block, aligning continuation lines. */
function renderLabeledLines(
  indent: string,
  label: "note" | "help",
  text: string,
  color: boolean,
): string[] {
  const prefix = `${indent}= ${label}: `;
  const continuation = " ".repeat(prefix.length);
  const labelText = color ? `${ansi.bold}${label}:${ansi.reset}` : `${label}:`;
  return text.split("\n").map((line, index) => {
    if (index === 0) {
      return `${indent}= ${labelText} ${line}`;
    }
    return `${continuation}${line}`;
  });
}

/** Colors the caret run under a snippet, leaving its leading spaces plain. */
function colorizeCarets(carets: string, severity: DiagnosticSeverity): string {
  const firstCaret = carets.indexOf("^");
  if (firstCaret < 0) {
    return carets;
  }
  const color = severity === "error" ? ansi.boldRed : ansi.boldYellow;
  return `${carets.slice(0, firstCaret)}${color}${carets.slice(firstCaret)}${ansi.reset}`;
}

/** Whether `text` already contains a rendered diagnostic. */
export function containsRenderedDiagnostic(text: string): boolean {
  return text.includes("error[APO-") || text.includes("warning[APO-");
}

/** The diagnostic code a framework error code renders as. */
export function toDiagnosticCode(code: AponiaErrorCode): DiagnosticCode {
  return diagnosticCodeByFrameworkCode[code] ?? "APO-E200";
}

/** The framework error codes with a specific diagnostic code; the rest fall back to `APO-E200`. */
const diagnosticCodeByFrameworkCode: Partial<Readonly<Record<AponiaErrorCode, DiagnosticCode>>> =
  Object.freeze({
    MISSING_PROVIDER: "APO-E201",
    AMBIGUOUS_PROVIDER: "APO-E202",
    UNGUARDED_AUTHORIZATION: "APO-E203",
    INVALID_CONFIGURATION: "APO-E204",
    INVALID_CONFIGURATION_VALUE: "APO-E205",
    UNSAFE_CODE_GENERATION: "APO-E206",
    DUPLICATE_MODULE: "APO-E207",
    MODULE_CYCLE: "APO-E208",
    DUPLICATE_PROVIDER: "APO-E209",
    PROVIDER_CYCLE: "APO-E210",
    INVALID_EXPORT: "APO-E211",
    INVALID_CONTROLLER: "APO-E212",
    INVALID_MODULE: "APO-E213",
    INVALID_PROVIDER: "APO-E214",
    UNRESOLVED_CONSTRUCTOR_DEPENDENCIES: "APO-E215",
    INVALID_VALIDATION_MODEL: "APO-E216",
    DUPLICATE_ROUTE: "APO-E217",
    MISSING_REQUEST_CONTEXT: "APO-E218",
    STALE_LIFETIME: "APO-E219",
    ASYNC_PROVIDER_RESOLUTION: "APO-E220",
    UNSUPPORTED_PROVIDER_SCOPE: "APO-E221",
  });

/** The generic fix a diagnostic code names when the throw site gave none. */
function genericHelp(code: DiagnosticCode): string {
  switch (code) {
    case "APO-E201":
      return "Declare the token in a module the requesting module imports, and export it from that module.";
    case "APO-E202":
      return "Export the token from only one of the listed modules, or re-export one shared provider from both.";
    case "APO-E203":
      return "Add the guard the route's declared authorization needs, or mark the route @Public() when it needs none.";
    case "APO-E204":
    case "APO-E205":
      return "Correct the named configuration values and try again.";
    case "APO-E206":
      return "Fix the safety issues the build reports, or pass --no-strict-safety to build without the gate.";
    case "APO-E207":
      return "Give each module definition a distinct id, or reuse the same definition object instead of declaring it twice.";
    case "APO-E208":
      return "Break the import cycle: move the shared provider into a third module both sides import.";
    case "APO-E209":
      return "Declare the token once per module, or give each declaration a distinct token.";
    case "APO-E210":
      return "Break the cycle: extract the shared dependency both providers need, or declare one side with forwardRef().";
    case "APO-E211":
      return "Remove the token from exports, or declare a provider for it in this module.";
    case "APO-E212":
      return "Declare the controller without a scope, or with Scope.REQUEST.";
    case "APO-E213":
      return "Declare the module with the shape defineModule accepts, and import it from the root module.";
    case "APO-E214":
      return "Declare the provider with one of the four provider kinds (value, class, factory, alias).";
    case "APO-E215":
      return "Declare the constructor dependencies the provider needs, or mark the ones that may be absent @Optional().";
    case "APO-E216":
      return "Declare the route's validation with a Standard Schema validator or a @Validation() model class.";
    case "APO-E217":
      return "Give each route a distinct method and path, or remove the duplicate registration.";
    case "APO-E218":
      return "Resolve it inside a request handler, or change the provider to singleton scope.";
    case "APO-E219":
      return "Do not keep a request-scoped instance past the request; resolve it again inside the new request.";
    case "APO-E220":
      return "Read the provider after the boot, or declare a singleton scope.";
    case "APO-E221":
      return "Declare one of the supported scopes (singleton, request, transient) or omit scope.";
    default:
      return "Fix the reported problem and try again.";
  }
}

/**
 * Lowers a framework error to its structured diagnostic. The title is the
 * error message's first line; a multi-line message keeps its remaining lines
 * as the note. A code with no specific diagnostic renders as `APO-E200`
 * with the framework code in the note, so no failure is ever unrenderable.
 */
export function toDiagnostic(error: AponiaError): RustDiagnostic {
  const code = toDiagnosticCode(error.code);
  const [firstLine, ...rest] = error.message.split("\n");
  const note =
    rest.length > 0
      ? rest.join("\n")
      : code === "APO-E200"
        ? `framework error code ${error.code}.`
        : undefined;
  return {
    severity: "error",
    code,
    title: firstLine ?? error.message,
    ...(note === undefined ? {} : { note }),
    help: genericHelp(code),
  };
}

/**
 * Renders a framework error as a diagnostic. A message that is already a
 * rendered diagnostic passes through unchanged, so a converted throw site
 * is never wrapped a second time.
 */
export function formatAponiaError(
  error: AponiaError,
  options: DiagnosticRenderOptions = {},
): string {
  if (containsRenderedDiagnostic(error.message)) {
    return error.message;
  }
  return formatDiagnostic(toDiagnostic(error), options);
}

/**
 * Builds a framework error whose message is the rendered diagnostic and
 * whose details carry the diagnostic itself, so the structured data stays
 * available to machine consumers beside the text.
 *
 * @param code - The framework error code naming the failure.
 * @param diagnostic - The structured diagnostic, without the severity: it is
 *   always an error here. Its `code` must be the diagnostic code for `code`.
 * @param details - The structured facts beside the diagnostic.
 * @returns The error to throw.
 */
export function diagnosticError(
  code: AponiaErrorCode,
  diagnostic: Omit<RustDiagnostic, "severity">,
  details: Readonly<Record<string, unknown>> = {},
): AponiaError {
  const structured: RustDiagnostic = Object.freeze({ ...diagnostic, severity: "error" });
  return new AponiaError(code, formatDiagnostic(structured), {
    ...details,
    diagnostic: structured,
  });
}

/**
 * Renders any failure the request path logs, as a diagnostic. A framework
 * error renders through {@link formatAponiaError}; a plain error renders as
 * the generic `APO-E200` with its message as the title; anything else
 * renders as an unhandled failure. Already-rendered text passes through.
 */
export function formatErrorForLog(error: unknown, options: DiagnosticRenderOptions = {}): string {
  if (error instanceof Error && containsRenderedDiagnostic(error.message)) {
    return error.message;
  }
  if (
    error instanceof Error &&
    "code" in error &&
    typeof (error as { code: unknown }).code === "string"
  ) {
    return formatAponiaError(error as AponiaError, options);
  }
  const title =
    error instanceof Error
      ? (error.message.split("\n")[0] ?? "An unhandled request failure occurred.")
      : "An unhandled request failure occurred.";
  return formatDiagnostic(
    {
      severity: "error",
      code: "APO-E200",
      title,
      help: "Fix the handler so it does not throw, or add an exception filter that answers this failure.",
    },
    options,
  );
}
