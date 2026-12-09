import { describe, expect, it } from "bun:test";
import {
  AponiaError,
  createToken,
  defineModule,
  provideClass,
  provideFactory,
} from "@aponiajs/common";
import { compileModuleGraph } from "../index.ts";
import { formatMissingProviderDiagnostic, formatSafetyDiagnostic } from "./diagnostic-formatter.ts";

describe("DI Diagnostic Formatter", () => {
  it("renders codeframe, diagnosis, and copy-paste quick fix when provider is declared but not exported", () => {
    const formatted = formatMissingProviderDiagnostic({
      token: "UsersService",
      requestingModule: "OrdersModule",
      declaringModule: "UsersModule",
      isImported: true,
      isExported: false,
    });

    expect(formatted).toContain("error[APO-E201]:");
    expect(formatted).toContain("= note:");
    expect(formatted).toContain(
      '"UsersService" is declared in "UsersModule", and "OrdersModule" imports "UsersModule"',
    );
    expect(formatted).toContain("= help:");
    expect(formatted).toContain("+    exports: [UsersService]");
  });

  it("renders codeframe, diagnosis, and copy-paste quick fix when declaring module is not imported", () => {
    const formatted = formatMissingProviderDiagnostic({
      token: "AuthService",
      requestingModule: "BillingModule",
      declaringModule: "AuthModule",
      isImported: false,
    });

    expect(formatted).toContain("error[APO-E201]:");
    expect(formatted).toContain("= note:");
    expect(formatted).toContain(
      '"AuthService" is declared in "AuthModule", but "BillingModule" does not import "AuthModule"',
    );
    expect(formatted).toContain("= help:");
    expect(formatted).toContain("+    imports: [AuthModule]");
  });

  it("renders codeframe, diagnosis, and copy-paste quick fix when token is not declared anywhere", () => {
    const formatted = formatMissingProviderDiagnostic({
      token: "ConfigService",
      requestingModule: "AppModule",
    });

    expect(formatted).toContain("error[APO-E201]:");
    expect(formatted).toContain("= note:");
    expect(formatted).toContain(
      'Token "ConfigService" is not declared in any module in the dependency graph',
    );
    expect(formatted).toContain("= help:");
    expect(formatted).toContain("+    providers: [ConfigService]");
  });

  it("attaches formatted diagnostic and quick fix to MISSING_PROVIDER error during graph compilation", () => {
    class UsersService {}
    class OrdersService {
      constructor(readonly users: UsersService) {}
    }

    const usersModule = defineModule({
      id: "UsersModule",
      providers: [provideClass(UsersService, [])],
      exports: [], // forgotten export
    });

    const ordersModule = defineModule({
      id: "OrdersModule",
      imports: [usersModule],
      providers: [provideClass(OrdersService, [UsersService] as const)],
    });

    const rootModule = defineModule({
      id: "RootModule",
      imports: [ordersModule],
    });

    try {
      compileModuleGraph(rootModule);
      expect().fail("Should have thrown MISSING_PROVIDER");
    } catch (error) {
      expect(error).toBeInstanceOf(AponiaError);
      const aponiaError = error as AponiaError;
      expect(aponiaError.code).toBe("MISSING_PROVIDER");
      expect(aponiaError.message).toContain("error[APO-E201]:");
      expect(aponiaError.message).toContain("= help:");
      expect(aponiaError.message).toContain("+    exports: [UsersService]");
      const diagnostic = aponiaError.details.diagnostic as {
        code: string;
        title: string;
        note: string;
        help: string;
      };
      expect(diagnostic.code).toBe("APO-E201");
      expect(diagnostic.title).toContain("UsersService");
      expect(diagnostic.note).toContain("UsersModule");
      expect(diagnostic.help).toContain("+    exports: [UsersService]");
    }
  });

  it("attaches import quick fix when dependency is in unimported module", () => {
    class ProviderService {}
    class Consumer {
      constructor(readonly dep: ProviderService) {}
    }

    const providerModule = defineModule({
      id: "ProviderModule",
      providers: [provideClass(ProviderService, [])],
      exports: [ProviderService],
    });

    const consumerModule = defineModule({
      id: "ConsumerModule",
      imports: [], // missing import
      providers: [provideClass(Consumer, [ProviderService] as const)],
    });

    const root = defineModule({
      id: "Root",
      imports: [consumerModule, providerModule],
    });

    try {
      compileModuleGraph(root);
      expect().fail("Should have thrown MISSING_PROVIDER");
    } catch (error) {
      expect(error).toBeInstanceOf(AponiaError);
      const aponiaError = error as AponiaError;
      expect(aponiaError.code).toBe("MISSING_PROVIDER");
      expect(aponiaError.message).toContain("+    imports: [ProviderModule]");
    }
  });

  it("attaches provide quick fix when dependency is not declared anywhere", () => {
    const orphanToken = createToken<string>("OrphanToken");
    const consumerToken = createToken<string>("Consumer");

    const consumerModule = defineModule({
      id: "OrphanConsumerModule",
      providers: [provideFactory(consumerToken, [orphanToken] as const, (dep) => dep)],
    });

    try {
      compileModuleGraph(consumerModule);
      expect().fail("Should have thrown MISSING_PROVIDER");
    } catch (error) {
      expect(error).toBeInstanceOf(AponiaError);
      const aponiaError = error as AponiaError;
      expect(aponiaError.code).toBe("MISSING_PROVIDER");
      expect(aponiaError.message).toContain("+    providers: [OrphanToken]");
    }
  });
});

describe("Safety Diagnostic Formatter", () => {
  it("renders a rustc-style diagnostic with code, location, snippet, underline, and help", () => {
    const formatted = formatSafetyDiagnostic({
      code: "APO-E101",
      title: 'request-scoped value stored in long-lived field "lastUser" of "UsersService"',
      file: "src/users/users.service.ts",
      line: 42,
      column: 5,
      length: 12,
      snippet: "    this.lastUser = user;",
      help: 'read the value through RequestContextService.scoped() on every use instead of storing it in "lastUser".',
    });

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

  it("underlines to the end of the line when no length is given", () => {
    const formatted = formatSafetyDiagnostic({
      code: "APO-E104",
      title: 'route "POST /users" reads @Body() without validation',
      file: "src/users/users.controller.ts",
      line: 9,
      column: 3,
      snippet: "  create(@Body() body: CreateUser) {",
      help: "declare the body schema on the route (@Post({ body: <Model> })) or type the parameter with a @Validation() model class.",
    });

    expect(formatted).toContain("9 |   create(@Body() body: CreateUser) {");
    expect(formatted).toContain("  |   ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^");
    expect(formatted).toContain("= help: declare the body schema on the route");
  });

  it("aligns the gutter for a single-digit line number", () => {
    const formatted = formatSafetyDiagnostic({
      code: "APO-E105",
      title: 'owned value "lease" is never consumed or closed',
      file: "src/leases/leases.service.ts",
      line: 7,
      column: 9,
      length: 5,
      snippet: "  const lease = new Owned(value);",
      help: "declare it with using (using lease = new Owned(...)) or call lease.consume() / lease.dispose() before it goes out of scope.",
    });

    expect(formatted).toContain("  --> src/leases/leases.service.ts:7:9");
    expect(formatted).toContain("7 |   const lease = new Owned(value);");
    expect(formatted).toContain("  |         ^^^^^");
  });
});
