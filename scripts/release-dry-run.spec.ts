import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  packCommand,
  packPackages,
  parsePackArguments,
  runPackCommandEntry,
  runPackEntry,
} from "./pack.ts";
import { listPublishablePackages, publishArtifactDirectory } from "./packages.ts";

/**
 * `release:dry-run` is `bun run scripts/pack.ts`: one script that dry-run
 * packs every publishable workspace package, from the single package list
 * `scripts/packages.ts` owns. The cases below drive `packPackages`
 * directly with a stub runner — which is what the coverage lane records —
 * and keep a subprocess case only for what the process itself proves: the
 * exit code and the output that reaches the terminal.
 */
const repositoryRoot = resolve(import.meta.dir, "..");

interface DryRunResult {
  readonly exitCode: number;
  readonly output: string;
}

async function fixtureRoot(names: readonly string[], breakPackage?: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "aponia-release-dry-run-"));
  for (const name of names) {
    await mkdir(join(root, "packages", name), { recursive: true });
    await Bun.write(
      join(root, "packages", name, "package.json"),
      name === breakPackage
        ? `${JSON.stringify({ name: `probe-${name}` })}\n`
        : `${JSON.stringify({ name: `probe-${name}`, version: "1.0.0" })}\n`,
    );
  }
  return root;
}

describe("packCommand", () => {
  test("packs one package with bun pm pack --dry-run", () => {
    expect(packCommand("/workspace", { directory: "core" })).toEqual([
      "pm",
      "pack",
      "--cwd",
      join("/workspace", "packages", "core"),
      "--dry-run",
    ]);
  });

  test("writes a real tarball into the package artifact directory", () => {
    expect(packCommand("/workspace", { directory: "core" }, "release-artifacts")).toEqual([
      "pm",
      "pack",
      "--cwd",
      join("/workspace", "packages", "core"),
      "--destination",
      join("/workspace", "release-artifacts", "02-core"),
    ]);
  });

  test("resolves an absolute destination against itself, not the root", () => {
    expect(packCommand("/workspace", { directory: "core" }, "/tmp/artifacts")).toEqual([
      "pm",
      "pack",
      "--cwd",
      join("/workspace", "packages", "core"),
      "--destination",
      join("/tmp", "artifacts", "02-core"),
    ]);
  });

  test("refuses a package with no artifact directory", () => {
    expect(() => packCommand("/workspace", { directory: "alpha" }, "release-artifacts")).toThrow(
      "Package directory 'alpha' has no publish artifact directory.",
    );
  });
});

describe("parsePackArguments", () => {
  test("parses --destination in both forms and --print-names", () => {
    expect(parsePackArguments(["--destination", "release-artifacts"])).toEqual({
      destination: "release-artifacts",
      printNames: false,
    });
    expect(parsePackArguments(["--destination=canary-artifacts"])).toEqual({
      destination: "canary-artifacts",
      printNames: false,
    });
    expect(parsePackArguments(["--print-names"])).toEqual({
      destination: undefined,
      printNames: true,
    });
    expect(parsePackArguments([])).toEqual({ destination: undefined, printNames: false });
  });

  test("refuses a blank destination, both modes at once, and unknown flags", () => {
    expect(() => parsePackArguments(["--destination", "  "])).toThrow(
      "Invalid --destination value: it must not be blank.",
    );
    expect(() => parsePackArguments(["--destination"])).toThrow("Missing value for --destination.");
    expect(() => parsePackArguments(["--destination", "out", "--print-names"])).toThrow(
      "Cannot combine --destination with --print-names.",
    );
    expect(() => parsePackArguments(["--bogus"])).toThrow("Unknown pack argument: --bogus.");
  });
});

describe("packPackages", () => {
  test("packs every publishable package with the default runner", async () => {
    const root = await fixtureRoot(["alpha", "beta"]);
    try {
      const result = await packPackages({ root });
      expect(result.packed).toEqual(["probe-alpha", "probe-beta"]);
      expect(result.failures).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("packs every publishable package and skips the private one", async () => {
    const root = await fixtureRoot(["alpha", "beta"]);
    await mkdir(join(root, "packages", "facade"), { recursive: true });
    await Bun.write(
      join(root, "packages", "facade", "package.json"),
      `${JSON.stringify({ name: "probe-facade", version: "1.0.0", private: true })}\n`,
    );
    try {
      const seen: string[][] = [];
      const result = await packPackages({
        root,
        run: async (args) => {
          seen.push([...args]);
          return { exitCode: 0, stdout: "packed", stderr: "" };
        },
      });
      expect(result.packed).toEqual(["probe-alpha", "probe-beta"]);
      expect(result.failures).toEqual([]);
      expect(seen.map((args) => args.at(3))).toEqual([
        join(root, "packages", "alpha"),
        join(root, "packages", "beta"),
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("keeps packing after a failure and reports every failure", async () => {
    const root = await fixtureRoot(["alpha", "beta", "gamma"]);
    try {
      const result = await packPackages({
        root,
        run: async (args) => {
          const directory = args.at(3) ?? "";
          if (directory.endsWith("beta")) {
            return { exitCode: 1, stdout: "", stderr: "pack failed" };
          }
          return { exitCode: 0, stdout: "packed", stderr: "" };
        },
      });
      expect(result.packed).toEqual(["probe-alpha", "probe-gamma"]);
      expect(result.failures.map((failure) => failure.packageName)).toEqual(["probe-beta"]);
      expect(result.failures[0]?.output).toBe("pack failed");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("packs a real package into its artifact directory with --destination", async () => {
    const root = await fixtureRoot(["core"]);
    try {
      const seen: string[][] = [];
      const result = await packPackages({
        root,
        destination: "release-artifacts",
        run: async (args) => {
          seen.push([...args]);
          return { exitCode: 0, stdout: "packed", stderr: "" };
        },
      });
      expect(result.packed).toEqual(["probe-core"]);
      expect(result.failures).toEqual([]);
      expect(seen).toEqual([
        [
          "pm",
          "pack",
          "--cwd",
          join(root, "packages", "core"),
          "--destination",
          join(root, "release-artifacts", "02-core"),
        ],
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("packs every publishable workspace package into its artifact directory", async () => {
    const publishable = await listPublishablePackages(repositoryRoot);
    const seen: string[][] = [];
    const result = await packPackages({
      root: repositoryRoot,
      destination: "release-artifacts",
      run: async (args) => {
        seen.push([...args]);
        return { exitCode: 0, stdout: "packed", stderr: "" };
      },
    });
    expect(result.packed).toEqual(publishable.map((workspacePackage) => workspacePackage.name));
    expect(result.failures).toEqual([]);
    for (const workspacePackage of publishable) {
      const artifactDirectory = publishArtifactDirectory(workspacePackage.directory);
      expect(
        artifactDirectory,
        `${workspacePackage.directory} must have an artifact directory`,
      ).toBeDefined();
      expect(seen).toContainEqual([
        "pm",
        "pack",
        "--cwd",
        join(repositoryRoot, "packages", workspacePackage.directory),
        "--destination",
        join(repositoryRoot, "release-artifacts", artifactDirectory as string),
      ]);
    }
  });
});

describe("runPackEntry", () => {
  test("reports the packed packages and the failures", async () => {
    const root = await fixtureRoot(["alpha", "beta"]);
    try {
      const result = await runPackEntry({
        root,
        run: async (args) => {
          const directory = args.at(3) ?? "";
          if (directory.endsWith("beta")) {
            return { exitCode: 1, stdout: "", stderr: "pack failed" };
          }
          return { exitCode: 0, stdout: "packed", stderr: "" };
        },
      });
      expect(result.packed).toEqual(["probe-alpha"]);
      expect(result.failures.map((failure) => failure.packageName)).toEqual(["probe-beta"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reports the packed count when nothing fails", async () => {
    const root = await fixtureRoot(["alpha"]);
    try {
      const result = await runPackEntry({
        root,
        run: async () => ({ exitCode: 0, stdout: "packed", stderr: "" }),
      });
      expect(result.packed).toEqual(["probe-alpha"]);
      expect(result.failures).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("runPackCommandEntry", () => {
  test("prints the publishable package names with --print-names", async () => {
    const root = await fixtureRoot(["alpha", "beta"]);
    const lines: string[] = [];
    const originalLog = console.log;
    console.log = (...args: readonly unknown[]) => {
      lines.push(args.join(" "));
    };
    try {
      const exitCode = await runPackCommandEntry(["--print-names"], { root });
      expect(exitCode).toBe(0);
      expect(lines).toEqual(["probe-alpha", "probe-beta"]);
    } finally {
      console.log = originalLog;
      await rm(root, { recursive: true, force: true });
    }
  });

  test("packs with --destination and returns the failure count as the exit code", async () => {
    const root = await fixtureRoot(["core"]);
    try {
      const packed = await runPackCommandEntry(["--destination", "release-artifacts"], {
        root,
        run: async () => ({ exitCode: 0, stdout: "packed", stderr: "" }),
      });
      expect(packed).toBe(0);
      const failed = await runPackCommandEntry(["--destination", "release-artifacts"], {
        root,
        run: async () => ({ exitCode: 1, stdout: "", stderr: "pack failed" }),
      });
      expect(failed).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("release:dry-run subprocess", () => {
  async function runDryRun(breakPackage: string | undefined): Promise<DryRunResult> {
    const root = await fixtureRoot(["alpha", "beta", "gamma"], breakPackage);
    try {
      await mkdir(join(root, "scripts"), { recursive: true });
      await copyFile(join(repositoryRoot, "scripts", "pack.ts"), join(root, "scripts", "pack.ts"));
      await copyFile(
        join(repositoryRoot, "scripts", "packages.ts"),
        join(root, "scripts", "packages.ts"),
      );
      await Bun.write(
        join(root, "package.json"),
        `${JSON.stringify(
          {
            name: "probe",
            private: true,
            scripts: { "release:dry-run": "bun run scripts/pack.ts" },
          },
          undefined,
          2,
        )}\n`,
      );

      const child = Bun.spawn(["bun", "run", "release:dry-run"], {
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [exitCode, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      return { exitCode, output: `${stdout}\n${stderr}` };
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }

  test("succeeds when every package packs", async () => {
    const result = await runDryRun(undefined);

    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("probe-gamma");
    expect(result.output).toContain("3 package(s) packed.");
  });

  test("fails when a package fails, and keeps packing the rest", async () => {
    const result = await runDryRun("beta");

    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("probe-beta");
    // A failure in the middle must not stop the loop: the last package still packs.
    expect(result.output).toContain("probe-gamma");
    expect(result.output).toContain("1 package(s) failed to pack.");
  });

  test("fails when the last package fails", async () => {
    const result = await runDryRun("gamma");

    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("probe-gamma");
  });
});
