import { describe, expect, test } from "bun:test";
import { buildWorkspace, packageBuildOrder } from "./build-workspace.ts";
import { listWorkspacePackages, publishArtifactDirectory } from "./packages.ts";

const root = process.cwd();

describe("workspace build order", () => {
  test("builds publishable packages in publish artifact order, facade last", async () => {
    const packages = await listWorkspacePackages(root);
    const order = packageBuildOrder(packages);

    expect(order).toHaveLength(packages.length);
    expect(order[0]?.name).toBe("@aponiajs/common");
    expect(order.at(-1)?.name).toBe("aponiajs");

    const artifactDirectories = order
      .slice(0, -1)
      .map((target) => publishArtifactDirectory(target.directory.replace("packages/", "")));
    expect(artifactDirectories).toEqual(
      [...artifactDirectories].toSorted((left, right) => String(left).localeCompare(String(right))),
    );
  });

  test("builds every workspace dependency before its dependents", async () => {
    const packages = await listWorkspacePackages(root);
    const order = packageBuildOrder(packages);
    const position = new Map(order.map((target, index) => [target.name, index]));

    for (const workspacePackage of packages) {
      const manifest = (await Bun.file(`${root}/${workspacePackage.manifestPath}`).json()) as {
        readonly dependencies?: Readonly<Record<string, string>>;
        readonly peerDependencies?: Readonly<Record<string, string>>;
      };
      const dependencies = [
        ...Object.keys(manifest.dependencies ?? {}),
        ...Object.keys(manifest.peerDependencies ?? {}),
      ].filter((name) => position.has(name));
      for (const dependency of dependencies) {
        expect(
          position.get(dependency),
          `${dependency} must build before ${workspacePackage.name}`,
        ).toBeLessThan(position.get(workspacePackage.name) ?? -1);
      }
    }
  });

  test("stops at the first failure", async () => {
    const attempted: string[] = [];
    const result = await buildWorkspace({
      root,
      run: async (target) => {
        attempted.push(target.name);
        return target.name === "@aponiajs/compiler" ? 1 : 0;
      },
    });

    expect(result.failed).toBe("@aponiajs/compiler");
    expect(result.built).toEqual(["@aponiajs/common"]);
    expect(attempted).toEqual(["@aponiajs/common", "@aponiajs/compiler"]);
  });
});
