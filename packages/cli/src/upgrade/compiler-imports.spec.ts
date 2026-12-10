import { describe, expect, test } from "bun:test";
import { rewriteCompilerImports } from "./compiler-imports.ts";

describe("rewriteCompilerImports", () => {
  test("rewrites an import naming only lifetime members", () => {
    const result = rewriteCompilerImports(
      `import { LifetimeScope, withLifetime } from "@aponiajs/compiler";\n`,
    );

    expect(result.changed).toBe(true);
    expect(result.source).toBe(
      `import { LifetimeScope, withLifetime } from "@aponiajs/lifetimes";\n`,
    );
    expect(result.moved).toEqual(["LifetimeScope", "withLifetime"]);
    expect(result.kept).toEqual([]);
  });

  test("splits a mixed import into two statements", () => {
    const result = rewriteCompilerImports(
      `import { LifetimeScope, checkGeneratedInvokerContract } from "@aponiajs/compiler";\n`,
    );

    expect(result.changed).toBe(true);
    expect(result.source).toBe(
      `import { LifetimeScope } from "@aponiajs/lifetimes";\nimport { checkGeneratedInvokerContract } from "@aponiajs/compiler";\n`,
    );
    expect(result.moved).toEqual(["LifetimeScope"]);
    expect(result.kept).toEqual(["checkGeneratedInvokerContract"]);
  });

  test("leaves an import naming no lifetime member unchanged", () => {
    const source = `import { checkGeneratedInvokerContract } from "@aponiajs/compiler";\n`;
    const result = rewriteCompilerImports(source);

    expect(result.changed).toBe(false);
    expect(result.source).toBe(source);
    expect(result.kept).toEqual(["checkGeneratedInvokerContract"]);
  });

  test("rewrites type imports and re-exports the same way", () => {
    const result = rewriteCompilerImports(
      `import type { BorrowMode, BorrowToken } from "@aponiajs/compiler";\nexport type { StateMachine } from "@aponiajs/compiler";\n`,
    );

    expect(result.changed).toBe(true);
    expect(result.source).toBe(
      `import type { BorrowMode, BorrowToken } from "@aponiajs/lifetimes";\nexport type { StateMachine } from "@aponiajs/lifetimes";\n`,
    );
    expect(result.moved).toEqual(["BorrowMode", "BorrowToken", "StateMachine"]);
  });

  test("leaves other packages and other statements alone", () => {
    const source = `import { Module } from "@aponiajs/common";\nconst x = "@aponiajs/compiler";\n`;
    const result = rewriteCompilerImports(source);

    expect(result.changed).toBe(false);
    expect(result.source).toBe(source);
  });
});
