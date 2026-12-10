import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertSupportedBuilder,
  loadCliConfiguration,
  mergeConfiguration,
  resetConfigurationWarnings,
  resolveBuilder,
} from "./cli-configuration.ts";
import { generateSchematic } from "./schematic-generator.ts";
import { upgradeAponiaPackages } from "./upgrade-generator.ts";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  resetConfigurationWarnings();
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function project(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "aponia-cli-config-"));
  temporaryDirectories.push(root);
  return root;
}

describe("the CLI configuration", () => {
  test("reads the defaults when no file exists", async () => {
    const root = await project();
    const loaded = await loadCliConfiguration(root);
    expect(loaded.source).toBe("defaults");
    expect(loaded.configuration.collection).toBe("@aponiajs/schematics");
  });

  test("refuses an unknown language, an unknown builder, and the deprecated webpack flag", () => {
    expect(() => mergeConfiguration({ language: "coffee" }, "aponia-cli.json")).toThrow(
      'error[APO-E301]: Unrecognized language "coffee" in aponia-cli.json.\n  = help: Use "ts" or "js".',
    );
    expect(() =>
      mergeConfiguration({ compilerOptions: { builder: "esbuild" } }, "aponia-cli.json"),
    ).toThrow('error[APO-E301]: Unknown builder "esbuild".\n  = help: Use "tsc" or "swc".');
    expect(() =>
      mergeConfiguration({ compilerOptions: { webpack: true } }, "aponia-cli.json"),
    ).toThrow(
      'error[APO-E301]: The "webpack" builder is not supported by the Aponia CLI.\n  = help: Use "tsc" or "swc": both map to the workspace\'s Bun/Vite+ build.',
    );
  });

  test("resolves the supported builders", () => {
    expect(resolveBuilder({})).toBe("tsc");
    expect(resolveBuilder({ builder: "swc" })).toBe("swc");
    expect(resolveBuilder({ builder: { type: "swc" } })).toBe("swc");
    expect(() => assertSupportedBuilder({ builder: { type: "rspack" } })).toThrow(
      'The "rspack" builder is not supported by the Aponia CLI.',
    );
  });

  test("rejects a JSON document that is not an object", async () => {
    const root = await project();
    await Bun.write(join(root, "aponia-cli.json"), "[]");
    expect(loadCliConfiguration(root)).rejects.toThrow(
      'Could not parse "aponia-cli.json". Ensure it contains valid JSON.',
    );
  });
});

describe("the upgrade generator", () => {
  test("refuses a missing manifest and a tag that disagrees with the release", async () => {
    const root = await project();
    const options = {
      command: "generate" as const,
      schematic: "upgrade" as const,
      dryRun: false,
      skipImport: false,
      crud: false,
      type: "rest" as const,
      cwd: root,
    };
    expect(upgradeAponiaPackages(root, options)).rejects.toThrow(
      `Could not find "package.json" in "${root}".`,
    );

    await Bun.write(join(root, "package.json"), JSON.stringify({ name: "sample" }));
    expect(upgradeAponiaPackages(root, { ...options, tag: "canary" })).rejects.toThrow(
      "does not match this release.",
    );
  });

  test("runs the package manager after a successful rewrite and reports its failure", async () => {
    const root = await project();
    await Bun.write(
      join(root, "package.json"),
      JSON.stringify({ name: "sample", dependencies: { "@aponiajs/common": "0.0.1" } }),
    );
    const options = {
      command: "generate" as const,
      schematic: "upgrade" as const,
      dryRun: false,
      skipImport: false,
      crud: false,
      type: "rest" as const,
      cwd: root,
    };

    const success = spyOn(Bun, "spawn").mockReturnValue({
      exited: Promise.resolve(0),
    } as ReturnType<typeof Bun.spawn>);
    try {
      await upgradeAponiaPackages(root, options);
      expect(success).toHaveBeenCalledTimes(1);
    } finally {
      success.mockRestore();
    }

    const failure = spyOn(Bun, "spawn").mockReturnValue({
      exited: Promise.resolve(1),
    } as ReturnType<typeof Bun.spawn>);
    try {
      expect(upgradeAponiaPackages(root, options)).rejects.toThrow(
        "The package manager failed after upgrading the Aponia packages.",
      );
    } finally {
      failure.mockRestore();
    }
  });

  test("runs the v2 codemods after the bump with --to 2, and refuses other targets", async () => {
    const root = await project();
    await mkdir(join(root, "src"), { recursive: true });
    await Bun.write(
      join(root, "src", "app.module.ts"),
      `import { LifetimeScope } from "@aponiajs/compiler";\nconst m = CacheModule.register({});\n`,
    );
    await Bun.write(
      join(root, "package.json"),
      JSON.stringify({
        name: "sample",
        dependencies: { "@aponiajs/common": "0.0.1" },
        scripts: { "version:promote": "bun run version:bump" },
      }),
    );
    const options = {
      command: "generate" as const,
      schematic: "upgrade" as const,
      dryRun: false,
      skipImport: false,
      crud: false,
      type: "rest" as const,
      cwd: root,
      skipInstall: true,
      to: "2",
    };

    const result = await generateSchematic(options);

    expect(result.changes.map((change) => change.path).sort()).toEqual([
      "package.json",
      "src/app.module.ts",
    ]);
    expect(result.notes?.join("\n")).toContain("Manual steps");
    expect(await Bun.file(join(root, "src", "app.module.ts")).text()).toContain(
      "CacheModule.forRoot",
    );
    expect(await Bun.file(join(root, "package.json")).text()).toContain("version:patch");
    expect(generateSchematic({ ...options, to: "3" })).rejects.toThrow(
      'Option "--to" must be "2"',
    );
  });
});
