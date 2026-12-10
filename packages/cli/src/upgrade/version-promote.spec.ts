import { describe, expect, test } from "bun:test";
import { rewriteVersionPromote } from "./version-promote.ts";

describe("rewriteVersionPromote", () => {
  test("rewrites the version:promote script key", () => {
    const result = rewriteVersionPromote(
      `{\n  "scripts": {\n    "version:promote": "bun run version:bump -- --release patch --yes"\n  }\n}\n`,
    );

    expect(result.changed).toBe(true);
    expect(result.source).toContain('"version:patch"');
    expect(result.source).not.toContain("version:promote");
  });

  test("leaves a manifest without the script unchanged", () => {
    const source = `{\n  "scripts": {\n    "version:patch": "bun run version:bump -- --release patch --yes"\n  }\n}\n`;
    const result = rewriteVersionPromote(source);

    expect(result.changed).toBe(false);
    expect(result.source).toBe(source);
  });
});
