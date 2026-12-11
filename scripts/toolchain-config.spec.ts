import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * Bun chooses the transpiler configuration from the **process working
 * directory**, not from the file being run. A package whose `tsconfig.json`
 * omits the decorator options therefore does not fail loudly when a command runs
 * from that directory: decorators are transpiled with stage-3 semantics, method
 * decorator metadata lands on the wrong receiver, `design:paramtypes` is never
 * emitted, and a decorated controller ends up with an empty route plan. The
 * application answers `404` and nothing is thrown.
 *
 * That is how the package-scoped lane the root guide documents spent a while
 * failing while the same tests passed from the repository root. Declaring both
 * options in every package makes the outcome independent of the directory a
 * command is started from, which is the property worth holding.
 *
 * This guard checks the configuration rather than the symptom: proving the
 * behaviour needs a decorated application booted from each package directory,
 * which is what the package lanes themselves do.
 */
/**
 * Resolves one tsconfig's effective compiler options by following its
 * `extends` chain. A child file replaces the parent's options key by key,
 * so the effective value of an option is the first value found walking from
 * the package config toward the base. This is the same resolution
 * TypeScript and Bun apply, which is what makes the assertion meaningful:
 * a package may inherit the decorator options from `tsconfig.base.json`
 * instead of restating them, but the effective configuration must still
 * declare both.
 */
async function resolveCompilerOptions(
  configPath: string,
): Promise<Readonly<Record<string, unknown>>> {
  const config = (await Bun.file(configPath).json()) as {
    readonly compilerOptions?: Readonly<Record<string, unknown>>;
    readonly extends?: unknown;
  };
  const parentOptions =
    typeof config.extends === "string"
      ? await resolveCompilerOptions(join(dirname(configPath), config.extends))
      : {};
  return { ...parentOptions, ...config.compilerOptions };
}

describe("toolchain configuration", () => {
  test("declares the decorator transpiler options in every package tsconfig", async () => {
    const directories = (await readdir("packages", { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted();

    expect(directories.length).toBeGreaterThan(0);

    for (const name of directories) {
      const path = join("packages", name, "tsconfig.json");
      const compilerOptions = await resolveCompilerOptions(path);

      expect(compilerOptions.experimentalDecorators, `${path}`).toBe(true);
      expect(compilerOptions.emitDecoratorMetadata, `${path}`).toBe(true);
    }
  });

  test("every package tsconfig extends the shared base", async () => {
    const directories = (await readdir("packages", { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted();

    for (const name of directories) {
      for (const file of ["tsconfig.json", "tsconfig.build.json"]) {
        const path = join("packages", name, file);
        if (!(await Bun.file(path).exists())) {
          continue;
        }
        const config = (await Bun.file(path).json()) as { readonly extends?: unknown };
        expect(config.extends, `${path} must extend the shared base`).toBe(
          "../../tsconfig.base.json",
        );
      }
    }
  });

  /**
   * The Bun version is pinned in five places that nothing kept in step: the
   * `packageManager` field, the `devEngines` requirement beside it, `mise.toml`
   * for a local checkout, `bun-version` in every workflow, and the README badge.
   * A version that drifts between them is invisible until CI fails on a tree
   * that passes locally, or a contributor reproduces a bug on a release the
   * maintainer never ran.
   *
   * `packageManager` is the source of truth because it is the field the
   * ecosystem reads; everything else is asserted against it.
   */
  test("pins one Bun version across the toolchain and CI", async () => {
    const rootManifest = (await Bun.file("package.json").json()) as {
      readonly packageManager?: string;
      readonly devEngines?: { readonly packageManager?: { readonly version?: string } };
    };
    const declared = rootManifest.packageManager?.replace(/^bun@/, "");
    if (declared === undefined) {
      throw new Error("package.json must declare packageManager as bun@<version>.");
    }
    expect(declared).toMatch(/^\d+\.\d+\.\d+$/);
    expect(rootManifest.devEngines?.packageManager?.version, "package.json devEngines").toBe(
      declared,
    );

    const mise = await Bun.file("mise.toml").text();
    expect(/bun\s*=\s*"([^"]+)"/.exec(mise)?.[1], "mise.toml").toBe(declared);

    const starter = (await Bun.file("packages/cli/templates/application/package.json").json()) as {
      readonly packageManager?: string;
    };
    expect(starter.packageManager, "starter packageManager").toBe(`bun@${declared}`);

    const workflowNames = (await readdir(".github/workflows")).filter((name) =>
      name.endsWith(".yml"),
    );
    let pins = 0;
    for (const name of workflowNames) {
      const path = join(".github/workflows", name);
      for (const match of (await Bun.file(path).text()).matchAll(/bun-version:\s*(\S+)/g)) {
        pins += 1;
        // Paired with the path so a failure names the workflow that drifted.
        expect([path, match[1]]).toEqual([path, declared]);
      }
    }

    // A workflow that stopped pinning Bun altogether would satisfy every
    // assertion above while letting CI float to whatever `setup-bun` defaults
    // to, which is the drift this test exists to catch.
    expect(pins, "workflow bun-version pins").toBeGreaterThan(0);

    expect(await Bun.file("README.md").text(), "README badge").toContain(`badge/Bun-${declared}-`);
  });
});
