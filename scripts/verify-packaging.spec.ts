import { describe, expect, test } from "bun:test";

import {
  packagingCheckCommands,
  readEntryTarget,
  runPackagingChecks,
  verifyPackaging,
  type CommandRunner,
  type PackagingCheck,
} from "./verify-packaging.ts";
import { listPublishablePackages } from "./packages.ts";

describe("readEntryTarget", () => {
  test("reads a string export", () => {
    expect(readEntryTarget({ exports: { ".": "./dist/index.mjs" } })).toBe("./dist/index.mjs");
  });

  test("reads the default of a conditional export", () => {
    expect(
      readEntryTarget({
        exports: { ".": { types: "./dist/index.d.mts", default: "./dist/index.mjs" } },
      }),
    ).toBe("./dist/index.mjs");
  });

  test("returns undefined without a dot export", () => {
    expect(readEntryTarget({ exports: { "./package.json": "./package.json" } })).toBeUndefined();
    expect(readEntryTarget({})).toBeUndefined();
  });
});

describe("packagingCheckCommands", () => {
  const workspacePackage = { directory: "cache", name: "@aponiajs/cache" };

  test("runs publint against the package directory", () => {
    const checks = packagingCheckCommands(workspacePackage, undefined);
    expect(checks).toEqual([
      {
        packageName: "@aponiajs/cache",
        directory: "cache",
        tool: "publint",
        args: ["publint", "--strict", "packages/cache"],
      },
    ]);
  });

  test("adds attw against the tarball when the package has an entry point", () => {
    const checks = packagingCheckCommands(workspacePackage, "/tmp/aponiajs-cache-1.0.3.tgz");
    expect(checks.map((check) => check.tool)).toEqual(["publint", "attw"]);
    // esm-only profile: the workspace ships ESM-only packages, so the
    // default attw profile fails every package on node10 by design and
    // the node16 profile still fails on require()-resolves-to-ESM.
    expect(checks[1]?.args).toEqual([
      "attw",
      "--pack",
      "--profile",
      "esm-only",
      "/tmp/aponiajs-cache-1.0.3.tgz",
    ]);
  });
});

describe("runPackagingChecks", () => {
  test("records exit codes and merges stdout with stderr", async () => {
    const seen: string[][] = [];
    const run: CommandRunner = async (args) => {
      seen.push([...args]);
      return args[0] === "attw"
        ? { exitCode: 1, stdout: "", stderr: "attw: unresolvable" }
        : { exitCode: 0, stdout: "all good", stderr: "" };
    };
    const checks: PackagingCheck[] = [
      { packageName: "@aponiajs/cache", directory: "cache", tool: "publint", args: ["publint"] },
      { packageName: "@aponiajs/cache", directory: "cache", tool: "attw", args: ["attw"] },
    ];
    const results = await runPackagingChecks(checks, run);
    expect(seen).toEqual([["publint"], ["attw"]]);
    expect(results.map((result) => result.exitCode)).toEqual([0, 1]);
    expect(results[1]?.output).toBe("attw: unresolvable");
  });
});

describe("verifyPackaging", () => {
  test("checks every publishable package and skips attw only for create-aponia", async () => {
    const packages = await listPublishablePackages(process.cwd());
    const packed: string[] = [];
    const removed: string[] = [];
    const run: CommandRunner = async () => ({ exitCode: 0, stdout: "ok", stderr: "" });

    const result = await verifyPackaging({
      root: process.cwd(),
      run,
      exists: async () => true,
      pack: async (packageDirectory) => {
        const tarball = `${packageDirectory}/fake.tgz`;
        packed.push(tarball);
        return tarball;
      },
      remove: async (path) => {
        removed.push(path);
      },
    });

    // 43 packages with an entry point get publint + attw; create-aponia
    // has no "." export and gets publint only.
    expect(result.checked).toBe(packages.length * 2 - 1);
    expect(result.skippedAttw).toEqual(["create-aponia"]);
    expect(result.failures).toEqual([]);
    expect(packed).toHaveLength(packages.length - 1);
    expect(removed).toEqual(packed);
  });

  test("reports a failing tool run and a missing build entry", async () => {
    const run: CommandRunner = async (args) =>
      args[0] === "attw"
        ? { exitCode: 1, stdout: "", stderr: "attw: no types" }
        : { exitCode: 0, stdout: "ok", stderr: "" };

    const result = await verifyPackaging({
      root: process.cwd(),
      run,
      exists: async (path) => !path.endsWith("packages/cache/dist/index.mjs"),
      pack: async (packageDirectory) => `${packageDirectory}/fake.tgz`,
      remove: async () => {},
    });

    const reasons = result.failures.map((failure) =>
      "reason" in failure ? failure.reason : `${failure.packageName}:${failure.tool}`,
    );
    // cache has no built entry, so it fails before any tool runs; every
    // other package with an entry point fails attw.
    const cacheFailures = result.failures.filter(
      (failure) => failure.packageName === "@aponiajs/cache",
    );
    expect(cacheFailures).toHaveLength(1);
    expect("reason" in (cacheFailures[0] as object)).toBe(true);
    expect((cacheFailures[0] as { reason: string }).reason).toContain("Built entry");
    expect(reasons.filter((reason) => reason.endsWith(":attw"))).toHaveLength(42);
    expect(result.failures).toHaveLength(43);
  });
});
