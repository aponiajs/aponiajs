import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { rewriteV2Source, runV2Codemod } from "./v2-codemod.ts";

describe("rewriteV2Source", () => {
  test("applies the import and register rewrites together", () => {
    const { source, changed } = rewriteV2Source(
      `import { LifetimeScope } from "@aponiajs/compiler";\nconst m = CacheModule.register({});\n`,
    );

    expect(changed).toBe(true);
    expect(source).toBe(
      `import { LifetimeScope } from "@aponiajs/lifetimes";\nconst m = CacheModule.forRoot({});\n`,
    );
  });

  test("leaves a source with no v1 spelling unchanged", () => {
    const source = `import { Module } from "@aponiajs/common";\n`;
    expect(rewriteV2Source(source)).toEqual({ source, changed: false });
  });
});

describe("runV2Codemod", () => {
  async function fixture(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "aponia-upgrade-v2-"));
    await mkdir(join(root, "src"), { recursive: true });
    await Bun.write(
      join(root, "src", "app.module.ts"),
      `import { LifetimeScope } from "@aponiajs/compiler";\nimport { CacheModule } from "@aponiajs/cache";\nconst m = CacheModule.register({});\n`,
    );
    await Bun.write(join(root, "src", "plain.ts"), `export const one = 1;\n`);
    await mkdir(join(root, "node_modules", "probe"), { recursive: true });
    await Bun.write(
      join(root, "node_modules", "probe", "ignored.ts"),
      `const m = CacheModule.register({});\n`,
    );
    await Bun.write(
      join(root, "package.json"),
      `${JSON.stringify({ name: "probe", scripts: { "version:promote": "bun run version:bump" } }, undefined, 2)}\n`,
    );
    return root;
  }

  test("rewrites sources and the manifest, and lists the manual steps", async () => {
    const root = await fixture();
    try {
      const result = await runV2Codemod(root);

      expect(result.dryRun).toBe(false);
      expect(result.changes.map((change) => change.path).sort()).toEqual([
        "package.json",
        "src/app.module.ts",
      ]);
      expect(result.manualSteps.length).toBeGreaterThan(0);
      expect(await Bun.file(join(root, "src", "app.module.ts")).text()).toBe(
        `import { LifetimeScope } from "@aponiajs/lifetimes";\nimport { CacheModule } from "@aponiajs/cache";\nconst m = CacheModule.forRoot({});\n`,
      );
      expect(await Bun.file(join(root, "package.json")).text()).toContain("version:patch");
      expect(await Bun.file(join(root, "src", "plain.ts")).text()).toBe(`export const one = 1;\n`);
      expect(result.changes.map((change) => change.path)).not.toContain(
        "node_modules/probe/ignored.ts",
      );
      expect(await Bun.file(join(root, "node_modules", "probe", "ignored.ts")).text()).toBe(
        `const m = CacheModule.register({});\n`,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("reports without writing in a dry run", async () => {
    const root = await fixture();
    try {
      const result = await runV2Codemod(root, { dryRun: true });

      expect(result.dryRun).toBe(true);
      expect(result.changes.map((change) => change.path).sort()).toEqual([
        "package.json",
        "src/app.module.ts",
      ]);
      expect(await Bun.file(join(root, "src", "app.module.ts")).text()).toContain(
        "CacheModule.register",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
