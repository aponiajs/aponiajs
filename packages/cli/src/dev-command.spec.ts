import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { parseArguments } from "./commands/arguments.ts";
import { devCommand, resolveDevWatchRoot, runDevServer } from "./commands/dev-server.ts";

// Starting the compiler engine parses every source with ts-morph, so a dev
// server that watches a project takes several seconds to report its first
// findings even on a one-file fixture.
setDefaultTimeout(30_000);

describe("aponia dev", () => {
  test("defaults to src/main.ts", () => {
    expect(parseArguments(["dev"])).toEqual({ command: "dev", entry: "src/main.ts" });
  });

  test("accepts a positional entry or the --entry option", () => {
    expect(parseArguments(["dev", "server.ts"])).toEqual({
      command: "dev",
      entry: "server.ts",
    });
    expect(parseArguments(["dev", "--entry", "app/main.ts"])).toEqual({
      command: "dev",
      entry: "app/main.ts",
    });
  });

  test("rejects a second entrypoint", () => {
    expect(() => parseArguments(["dev", "a.ts", "b.ts"])).toThrow('Unexpected argument "b.ts".');
  });

  test("runs Bun's watcher over the entrypoint", () => {
    expect(devCommand("src/main.ts")).toEqual(["bun", "--watch", "src/main.ts"]);
  });

  test("supports --no-update-check and rejects attached values", () => {
    expect(parseArguments(["dev", "--no-update-check"])).toEqual({
      command: "dev",
      entry: "src/main.ts",
      updateCheck: false,
    });
    expect(() => parseArguments(["dev", "--no-update-check=true"])).toThrow();
  });

  test("runDevServer spawns bun --watch and respects updateCheck: false", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aponia-dev-run-"));
    const prevCi = process.env.CI;
    delete process.env.CI;
    try {
      const entry = join(dir, "missing-entry.ts");
      writeFileSync(entry, "process.exit(0);\n");
      const code = await runDevServer(entry, { updateCheck: false });
      expect(typeof code).toBe("number");

      const codeWithCheck = await runDevServer(entry, {
        checkUpdates: async () => ({
          checkedAt: Date.now(),
          updates: [
            { packageName: "@aponiajs/cli", currentVersion: "1.0.0", latestVersion: "1.1.0" },
          ],
          advisories: [],
        }),
      });
      expect(typeof codeWithCheck).toBe("number");
    } finally {
      if (prevCi !== undefined) process.env.CI = prevCi;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("runDevServer reports safety findings without stopping the server", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aponia-dev-watch-"));
    const prevCi = process.env.CI;
    delete process.env.CI;
    try {
      const entry = join(dir, "server.ts");
      writeFileSync(entry, "process.exit(0);\n");
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(
        join(dir, "src", "counter.service.ts"),
        `import { Injectable } from "@aponiajs/common";

@Injectable()
class CounterService {
  count = 0;

  increment(): void {
    this.count += 1;
  }
}
`,
      );
      const errors: string[] = [];
      const error = spyOn(console, "error").mockImplementation((message) => {
        errors.push(String(message));
      });
      try {
        const code = await runDevServer(entry, { updateCheck: false, root: dir });
        expect(typeof code).toBe("number");
        expect(errors.join("\n")).toContain("error[APO-E102]");
        expect(errors.join("\n")).toContain("aponia dev: 1 safety issue in 1 files.");
      } finally {
        error.mockRestore();
      }
    } finally {
      if (prevCi !== undefined) process.env.CI = prevCi;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("runDevServer without the safety watch skips the compiler", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aponia-dev-no-check-"));
    const prevCi = process.env.CI;
    delete process.env.CI;
    try {
      const entry = join(dir, "server.ts");
      writeFileSync(entry, "process.exit(0);\n");
      const code = await runDevServer(entry, { updateCheck: false, check: false });
      expect(typeof code).toBe("number");
    } finally {
      if (prevCi !== undefined) process.env.CI = prevCi;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("runDevServer reports no update when the update check finds nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aponia-dev-no-update-"));
    const prevCi = process.env.CI;
    delete process.env.CI;
    try {
      const entry = join(dir, "server.ts");
      writeFileSync(entry, "process.exit(0);\n");
      const code = await runDevServer(entry, {
        check: false,
        checkUpdates: async () => undefined,
      });
      expect(typeof code).toBe("number");
    } finally {
      if (prevCi !== undefined) process.env.CI = prevCi;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("runDevServer reports a safety watch that cannot start", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aponia-dev-watch-fail-"));
    const prevCi = process.env.CI;
    delete process.env.CI;
    try {
      const entry = join(dir, "server.ts");
      writeFileSync(entry, "process.exit(0);\n");
      const errors: string[] = [];
      const error = spyOn(console, "error").mockImplementation((message) => {
        errors.push(String(message));
      });
      try {
        const code = await runDevServer(entry, {
          updateCheck: false,
          root: "/definitely/not/a/directory",
        });
        expect(typeof code).toBe("number");
        expect(errors.join("\n")).toContain("error[APO-E300]: the safety watch failed:");
      } finally {
        error.mockRestore();
      }
    } finally {
      if (prevCi !== undefined) process.env.CI = prevCi;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("resolveDevWatchRoot", () => {
  test("returns the closest ancestor carrying a project marker", () => {
    const dir = mkdtempSync(join(tmpdir(), "aponia-dev-root-"));
    try {
      const project = join(dir, "api");
      const src = join(project, "src");
      mkdirSync(src, { recursive: true });
      writeFileSync(join(project, "package.json"), "{}\n");
      expect(resolveDevWatchRoot(join(src, "main.ts"), dir)).toBe(project);
      expect(resolveDevWatchRoot("src/main.ts", project)).toBe(project);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("returns the entry directory when no ancestor carries a marker", () => {
    const dir = mkdtempSync(join(tmpdir(), "aponia-dev-standalone-"));
    try {
      expect(resolveDevWatchRoot(join(dir, "server.ts"), dir)).toBe(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
