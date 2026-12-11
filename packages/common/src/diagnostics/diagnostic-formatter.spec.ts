import { describe, expect, it } from "bun:test";
import { AponiaError } from "../exceptions/aponia-error.ts";
import {
  containsRenderedDiagnostic,
  diagnosticError,
  formatAponiaError,
  formatDiagnostic,
  formatErrorForLog,
  shouldColorDiagnostics,
  toDiagnostic,
  toDiagnosticCode,
} from "./diagnostic-formatter.ts";

describe("formatDiagnostic", () => {
  it("renders a located error exactly like the safety diagnostic layout", () => {
    const formatted = formatDiagnostic(
      {
        severity: "error",
        code: "APO-E101",
        title: 'request-scoped value stored in long-lived field "lastUser" of "UsersService"',
        location: { file: "src/users/users.service.ts", line: 42, column: 5, length: 12 },
        snippet: "    this.lastUser = user;",
        help: 'read the value through RequestContextService.scoped() on every use instead of storing it in "lastUser".',
      },
      { color: false },
    );

    expect(formatted).toBe(
      [
        'error[APO-E101]: request-scoped value stored in long-lived field "lastUser" of "UsersService"',
        "  --> src/users/users.service.ts:42:5",
        "   |",
        "42 |     this.lastUser = user;",
        "   |     ^^^^^^^^^^^^",
        "   |",
        '   = help: read the value through RequestContextService.scoped() on every use instead of storing it in "lastUser".',
      ].join("\n"),
    );
  });

  it("renders a warning with the warning keyword and code", () => {
    const formatted = formatDiagnostic(
      {
        severity: "warning",
        code: "APO-W101",
        title: "aponia.json is deprecated; rename it to aponia-cli.json.",
        help: "Rename the file to aponia-cli.json. Support will be removed in the next minor release.",
      },
      { color: false },
    );

    expect(formatted).toBe(
      [
        "warning[APO-W101]: aponia.json is deprecated; rename it to aponia-cli.json.",
        "  = help: Rename the file to aponia-cli.json. Support will be removed in the next minor release.",
      ].join("\n"),
    );
  });

  it("renders a location-less error without inventing a file:line", () => {
    const formatted = formatDiagnostic(
      {
        severity: "error",
        code: "APO-E201",
        title: 'Cannot resolve dependency "UsersService" in "OrdersModule"',
        note: '"UsersService" is declared in "UsersModule", and "OrdersModule" imports "UsersModule", but "UsersModule" does not export "UsersService".',
        help: 'Add "UsersService" to the exports array in UsersModule.',
      },
      { color: false },
    );

    expect(formatted).toBe(
      [
        'error[APO-E201]: Cannot resolve dependency "UsersService" in "OrdersModule"',
        '  = note: "UsersService" is declared in "UsersModule", and "OrdersModule" imports "UsersModule", but "UsersModule" does not export "UsersService".',
        '  = help: Add "UsersService" to the exports array in UsersModule.',
      ].join("\n"),
    );
    expect(formatted).not.toContain("-->");
  });

  it("aligns multi-line help continuations under the help text", () => {
    const formatted = formatDiagnostic(
      {
        severity: "error",
        code: "APO-E201",
        title: 'Cannot resolve dependency "UsersService" in "OrdersModule"',
        help: 'Add "UsersService" to the exports array in UsersModule:\n     @Module({\n       providers: [UsersService],\n  +    exports: [UsersService],\n     })',
      },
      { color: false },
    );

    expect(formatted).toContain(
      '  = help: Add "UsersService" to the exports array in UsersModule:',
    );
    expect(formatted).toContain("          +    exports: [UsersService]");
  });

  it("underlines to the end of the line when no length is given", () => {
    const formatted = formatDiagnostic(
      {
        severity: "error",
        code: "APO-E104",
        title: 'route "POST /users" reads @Body() without validation',
        location: { file: "src/users/users.controller.ts", line: 9, column: 3 },
        snippet: "  create(@Body() body: CreateUser) {",
        help: "declare the body schema on the route.",
      },
      { color: false },
    );

    expect(formatted).toContain("9 |   create(@Body() body: CreateUser) {");
    expect(formatted).toContain("  |   ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^");
  });

  it("renders the location line without a snippet when no snippet is given", () => {
    const formatted = formatDiagnostic(
      {
        severity: "error",
        code: "APO-E203",
        title: 'Route "GET /admin" declares roles but no RolesGuard runs for it.',
        location: { file: "src/admin/admin.controller.ts", line: 12, column: 3 },
        help: "Add RolesGuard to the route, its controller, or the application's guards.",
      },
      { color: false },
    );

    expect(formatted).toContain("  --> src/admin/admin.controller.ts:12:3");
    expect(formatted).not.toContain("12 |");
  });

  it("colorizes the keyword, carets, and help label when color is on", () => {
    const formatted = formatDiagnostic(
      {
        severity: "error",
        code: "APO-E101",
        title: "something is wrong",
        location: { file: "src/a.ts", line: 1, column: 1, length: 3 },
        snippet: "abc",
        help: "fix it.",
      },
      { color: true },
    );

    expect(formatted).toContain("\u001b[1;31merror\u001b[0m[APO-E101]: something is wrong");
    expect(formatted).toContain("\u001b[1;31m^^^\u001b[0m");
    expect(formatted).toContain("\u001b[1mhelp:\u001b[0m fix it.");
  });

  it("colorizes a warning keyword yellow", () => {
    const formatted = formatDiagnostic(
      {
        severity: "warning",
        code: "APO-W103",
        title: 'Provider scope "singleton" is deprecated; use Scope.DEFAULT instead.',
        help: "Use Scope.DEFAULT instead.",
      },
      { color: true },
    );

    expect(formatted).toContain("\u001b[1;33mwarning\u001b[0m[APO-W103]:");
  });

  it("stays plain when color is off", () => {
    const formatted = formatDiagnostic(
      {
        severity: "error",
        code: "APO-E201",
        title: "plain",
        help: "fix it.",
      },
      { color: false },
    );

    expect(formatted).not.toContain("\u001b[");
  });
});

describe("shouldColorDiagnostics", () => {
  it("honors an explicit color option", () => {
    expect(shouldColorDiagnostics({ color: true })).toBe(true);
    expect(shouldColorDiagnostics({ color: false })).toBe(false);
  });

  it("stays plain when CI or NO_COLOR is set", () => {
    const previousCi = process.env.CI;
    const previousNoColor = process.env.NO_COLOR;
    try {
      process.env.CI = "true";
      expect(shouldColorDiagnostics()).toBe(false);
      delete process.env.CI;
      process.env.NO_COLOR = "1";
      expect(shouldColorDiagnostics()).toBe(false);
    } finally {
      if (previousCi === undefined) {
        delete process.env.CI;
      } else {
        process.env.CI = previousCi;
      }
      if (previousNoColor === undefined) {
        delete process.env.NO_COLOR;
      } else {
        process.env.NO_COLOR = previousNoColor;
      }
    }
  });

  it("reads the requested stream's terminal state", () => {
    expect(shouldColorDiagnostics({ stream: "stderr" })).toBe(
      process.stderr?.isTTY === true && process.env.CI === undefined,
    );
  });

  it("defaults to the terminal state when neither CI nor NO_COLOR is set", () => {
    const previousCi = process.env.CI;
    const previousNoColor = process.env.NO_COLOR;
    try {
      delete process.env.CI;
      delete process.env.NO_COLOR;
      expect(shouldColorDiagnostics()).toBe(process.stdout.isTTY === true);
    } finally {
      if (previousCi === undefined) {
        delete process.env.CI;
      } else {
        process.env.CI = previousCi;
      }
      if (previousNoColor === undefined) {
        delete process.env.NO_COLOR;
      } else {
        process.env.NO_COLOR = previousNoColor;
      }
    }
  });
});

describe("toDiagnosticCode", () => {
  it("maps boot and DI codes to their diagnostic codes", () => {
    expect(toDiagnosticCode("MISSING_PROVIDER")).toBe("APO-E201");
    expect(toDiagnosticCode("AMBIGUOUS_PROVIDER")).toBe("APO-E202");
    expect(toDiagnosticCode("UNGUARDED_AUTHORIZATION")).toBe("APO-E203");
    expect(toDiagnosticCode("INVALID_CONFIGURATION")).toBe("APO-E204");
    expect(toDiagnosticCode("INVALID_CONFIGURATION_VALUE")).toBe("APO-E205");
    expect(toDiagnosticCode("UNSAFE_CODE_GENERATION")).toBe("APO-E206");
    expect(toDiagnosticCode("DUPLICATE_MODULE")).toBe("APO-E207");
    expect(toDiagnosticCode("MODULE_CYCLE")).toBe("APO-E208");
    expect(toDiagnosticCode("DUPLICATE_PROVIDER")).toBe("APO-E209");
    expect(toDiagnosticCode("PROVIDER_CYCLE")).toBe("APO-E210");
    expect(toDiagnosticCode("MISSING_REQUEST_CONTEXT")).toBe("APO-E218");
    expect(toDiagnosticCode("UNSUPPORTED_PROVIDER_SCOPE")).toBe("APO-E221");
  });

  it("falls back to APO-E200 for codes with no specific diagnostic", () => {
    expect(toDiagnosticCode("WEBSOCKET_HANDLER_ERROR")).toBe("APO-E200");
  });
});

describe("toDiagnostic and formatAponiaError", () => {
  it("lowers a framework error to its code, title, and generic help", () => {
    const diagnostic = toDiagnostic(
      new AponiaError(
        "AMBIGUOUS_PROVIDER",
        'Token "Db" is exported by multiple imports of module "AppModule".',
        {
          module: "AppModule",
          token: "Db",
        },
      ),
    );

    expect(diagnostic).toEqual({
      severity: "error",
      code: "APO-E202",
      title: 'Token "Db" is exported by multiple imports of module "AppModule".',
      help: "Export the token from only one of the listed modules, or re-export one shared provider from both.",
    });
  });

  it("keeps a multi-line message's remaining lines as the note", () => {
    const diagnostic = toDiagnostic(
      new AponiaError(
        "INVALID_CONFIGURATION",
        "The policy is invalid.\nFirst problem.\nSecond problem.",
        {},
      ),
    );

    expect(diagnostic.title).toBe("The policy is invalid.");
    expect(diagnostic.note).toBe("First problem.\nSecond problem.");
  });

  it("names the framework code in the note for the generic fallback", () => {
    const diagnostic = toDiagnostic(
      new AponiaError("WEBSOCKET_HANDLER_ERROR", "The handler threw.", {}),
    );

    expect(diagnostic.code).toBe("APO-E200");
    expect(diagnostic.note).toBe("framework error code WEBSOCKET_HANDLER_ERROR.");
  });

  it("renders a framework error as a diagnostic", () => {
    const rendered = formatAponiaError(
      new AponiaError("MISSING_PROVIDER", 'Cannot resolve dependency "Db" in "AppModule".', {}),
      { color: false },
    );

    expect(rendered).toBe(
      [
        'error[APO-E201]: Cannot resolve dependency "Db" in "AppModule".',
        "  = help: Declare the token in a module the requesting module imports, and export it from that module.",
      ].join("\n"),
    );
  });

  it("passes an already-rendered message through unchanged", () => {
    const rendered =
      'error[APO-E201]: Cannot resolve dependency "Db" in "AppModule".\n  = help: Fix it.';
    expect(formatAponiaError(new AponiaError("MISSING_PROVIDER", rendered, {}))).toBe(rendered);
  });
});

describe("diagnosticError", () => {
  it("builds an error whose message is the diagnostic and whose details carry it", () => {
    const error = diagnosticError(
      "DUPLICATE_MODULE",
      {
        code: "APO-E207",
        title: 'Module id "AppModule" belongs to more than one definition.',
        help: "Give each module definition a distinct id, or reuse the same definition object instead of declaring it twice.",
      },
      { module: "AppModule" },
    );

    expect(error).toBeInstanceOf(AponiaError);
    expect(error.code).toBe("DUPLICATE_MODULE");
    expect(error.message).toBe(
      [
        'error[APO-E207]: Module id "AppModule" belongs to more than one definition.',
        "  = help: Give each module definition a distinct id, or reuse the same definition object instead of declaring it twice.",
      ].join("\n"),
    );
    expect(error.details.module).toBe("AppModule");
    const diagnostic = error.details.diagnostic as { code: string; title: string; help: string };
    expect(diagnostic.code).toBe("APO-E207");
    expect(diagnostic.title).toContain("AppModule");
    expect(Object.isFrozen(error.details.diagnostic)).toBe(true);
  });
});

describe("formatErrorForLog", () => {
  it("renders a framework error through its diagnostic code", () => {
    const rendered = formatErrorForLog(
      new AponiaError("PROVIDER_CYCLE", "Provider dependency cycle detected: A -> B -> A.", {}),
      { color: false },
    );

    expect(rendered).toContain("error[APO-E210]: Provider dependency cycle detected: A -> B -> A.");
  });

  it("renders a plain error as the generic APO-E200", () => {
    const rendered = formatErrorForLog(new Error("boom"), { color: false });

    expect(rendered).toBe(
      [
        "error[APO-E200]: boom",
        "  = help: Fix the handler so it does not throw, or add an exception filter that answers this failure.",
      ].join("\n"),
    );
  });

  it("renders a non-error failure as an unhandled failure", () => {
    const rendered = formatErrorForLog("string failure", { color: false });

    expect(rendered).toContain("error[APO-E200]: An unhandled request failure occurred.");
  });

  it("passes an already-rendered message through unchanged", () => {
    const rendered = "error[APO-E206]: The build is refused: 1 safety issue in 1 file.";
    expect(formatErrorForLog(new Error(rendered), { color: false })).toBe(rendered);
  });
});

describe("containsRenderedDiagnostic", () => {
  it("detects rendered errors and warnings", () => {
    expect(containsRenderedDiagnostic("error[APO-E201]: boom")).toBe(true);
    expect(containsRenderedDiagnostic("warning[APO-W101]: deprecated")).toBe(true);
    expect(containsRenderedDiagnostic("The build is refused.\n\nerror[APO-E101]: x")).toBe(true);
    expect(containsRenderedDiagnostic("Aponia CLI error: disk offline")).toBe(false);
  });
});
