import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test } from "bun:test";
import { versionedPackageFiles, versionedWorkspacePaths } from "./workspace-versions.ts";

const repositoryRoot = resolve(import.meta.dir, "..");
const packagesDirectory = join(repositoryRoot, "packages");

interface PublishablePackage {
  readonly directory: string;
  readonly name: string;
}

async function listPublishablePackages(): Promise<readonly PublishablePackage[]> {
  const entries = await readdir(packagesDirectory, { withFileTypes: true });
  const packages: PublishablePackage[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const manifest = (await Bun.file(
      join(packagesDirectory, entry.name, "package.json"),
    ).json()) as {
      readonly name?: unknown;
      readonly private?: unknown;
    };
    if (manifest.private === true) {
      continue;
    }
    if (typeof manifest.name !== "string") {
      throw new Error(`packages/${entry.name}/package.json must declare a package name.`);
    }
    packages.push({ directory: entry.name, name: manifest.name });
  }

  return packages.sort((left, right) => left.directory.localeCompare(right.directory));
}

const releaseGateCommands = [
  "bun run check",
  "bun run test:coverage",
  "bun run test:examples",
  "bun run test:vite-plus",
  "bun run build",
  "bun run test:generated-app",
  "bun run release:dry-run",
  "bun audit --audit-level=high",
] as const;

test("every publish path runs the complete validation matrix", async () => {
  const workflowPaths = [
    ".github/workflows/ci.yml",
    ".github/workflows/publish.yml",
    ".github/workflows/canary.yml",
  ] as const;

  for (const path of workflowPaths) {
    const workflow = await Bun.file(path).text();
    for (const command of releaseGateCommands) {
      expect(workflow, `${path} must run ${command}`).toContain(command);
    }
  }
});

test("the CI packaging job verifies published metadata with publint and attw", async () => {
  const workflow = await Bun.file(".github/workflows/ci.yml").text();
  expect(workflow).toContain("bun run verify:packaging");
});

test("every publishable workspace is covered by release, canary, version, and docs", async () => {
  const packages = await listPublishablePackages();
  const directories = packages.map((workspacePackage) => workspacePackage.directory);
  const names = packages.map((workspacePackage) => workspacePackage.name).sort();

  // The publish and canary workflows pack through the single pack script
  // instead of carrying their own mkdir and pack lists: `scripts/pack.ts`
  // reads the same package list the dry-run pack and the packaging checks
  // read, so a new package reaches npm without editing a workflow. The
  // coverage that every publishable package is packed into its artifact
  // directory is asserted in `scripts/release-dry-run.spec.ts`, against
  // the real workspace.
  for (const [workflowPath, artifact] of [
    [".github/workflows/publish.yml", "release-artifacts"],
    [".github/workflows/canary.yml", "canary-artifacts"],
  ] as const) {
    const workflow = await Bun.file(workflowPath).text();
    expect(workflow, `${workflowPath} must pack through scripts/pack.ts`).toContain(
      `bun run scripts/pack.ts --destination ${artifact}`,
    );
    expect(workflow, `${workflowPath} must not carry its own pack list`).not.toContain(
      "bun pm pack --cwd",
    );
    expect(workflow, `${workflowPath} must not carry its own mkdir list`).not.toContain(
      `mkdir -p ${artifact}/`,
    );
  }

  const publishWorkflow = await Bun.file(".github/workflows/publish.yml").text();
  expect(
    publishWorkflow,
    "publish.yml must point alias tags at every package via scripts/pack.ts",
  ).toContain("for package in $(bun run scripts/pack.ts --print-names)");

  const versionedDirectories = versionedPackageFiles
    .filter((file) => file.startsWith("packages/"))
    .map((file) => file.split("/")[1] as string)
    .sort();
  expect(
    versionedDirectories,
    "versionedPackageFiles must cover every publishable workspace",
  ).toEqual([...directories, "aponiajs"].sort());

  const lockDirectories = [...versionedWorkspacePaths]
    .map((workspacePath) => workspacePath.split("/")[1] as string)
    .sort();
  expect(lockDirectories, "versionedWorkspacePaths must cover every publishable workspace").toEqual(
    [...directories, "aponiajs"].sort(),
  );

  const packageDocs = await Bun.file("docs/reference/packages.md").text();
  const documented = [...packageDocs.matchAll(/^\|\s*\[?`(@aponiajs\/[^`]+|create-aponia)`/gm)]
    .map((match) => match[1] as string)
    .sort();
  expect(documented, "docs/reference/packages.md must list every publishable package").toEqual(
    names,
  );
});

test("CI isolates failures while preserving one required verify gate", async () => {
  const workflow = await Bun.file(".github/workflows/ci.yml").text();
  const requiredLanes = [
    "version",
    "quality",
    "bun_tests",
    "macos",
    "conformance",
    "integration",
    "packaging",
    "security",
  ] as const;

  for (const lane of requiredLanes) {
    expect(workflow).toContain(`  ${lane}:`);
    expect(workflow).toContain(`      - ${lane}`);
    expect(workflow).toContain(`needs.${lane}.result`);
  }

  expect(workflow).toContain("  verify:");
  expect(workflow).toContain("if: always()");
  expect(workflow).toContain("needs:\n      - version");
  expect(workflow).toMatch(/uses: actions\/dependency-review-action@[0-9a-f]{40}/);
  expect(workflow).toContain("if: github.event_name == 'pull_request'");
  expect(workflow).toContain("fail-on-severity: high");
});

test("CodeQL scans the TypeScript surface with pinned actions", async () => {
  const workflow = await Bun.file(".github/workflows/codeql.yml").text();

  expect(workflow).toContain("security-events: write");
  expect(workflow).toContain("javascript-typescript");
  expect(workflow).toContain("build-mode: none");
  expect(workflow).toContain("schedule:");
  expect(workflow).toContain("cron:");
  expect(workflow).toMatch(/github\/codeql-action\/init@[0-9a-f]{40}/);
  expect(workflow).toMatch(/github\/codeql-action\/analyze@[0-9a-f]{40}/);
});

test("release.yml grants the reusable publish workflow its nested jobs' permissions", async () => {
  const release = await Bun.file(".github/workflows/release.yml").text();
  const publishJob = release.split("  publish:")[1] ?? "";
  const permissions = publishJob.split("permissions:")[1]?.split("uses:")[0] ?? "";

  // A reusable-workflow call is the permission ceiling for every nested job,
  // so the caller must grant the union publish.yml's jobs request: the codeql
  // gate needs actions: read and security-events: write, and the sbom job
  // needs contents: write. GitHub validates this statically when the run
  // starts, so a narrower grant fails the whole run before any job executes.
  const publish = await Bun.file(".github/workflows/publish.yml").text();
  expect(publish).toContain("security-events: write");
  expect(publish).toContain("contents: write");

  expect(permissions).toContain("contents: write");
  expect(permissions).toContain("id-token: write");
  expect(permissions).toContain("actions: read");
  expect(permissions).toContain("security-events: write");
});

test("a tag-pinned CodeQL action is refused", () => {
  const tagPinned = "github/codeql-action/init@v4";

  expect(/github\/codeql-action\/init@[0-9a-f]{40}/.test(tagPinned)).toBe(false);
});

test("coverage tooling protects both line and function regressions", async () => {
  const configuration = await Bun.file("bunfig.toml").text();
  const manifest = (await Bun.file("package.json").json()) as {
    readonly scripts: Readonly<Record<string, string>>;
  };

  expect(configuration).toContain("coverageSkipTestFiles = true");
  expect(manifest.scripts["test:coverage"]).toContain("scripts/coverage-gate.ts");
});

test("the documentation site is built and published from the same sources", async () => {
  const workflow = await Bun.file(".github/workflows/docs.yml").text();

  expect(workflow).toContain("bun run docs:build");
  expect(workflow).toMatch(/actions\/upload-pages-artifact@[0-9a-f]{40}/);
  expect(workflow).toContain("path: docs-site");
  expect(workflow).toMatch(/actions\/deploy-pages@[0-9a-f]{40}/);
  expect(workflow).toContain("pages: write");
  // The default branch is tanya (alpha/beta development); main is stable,
  // and the site publishes from both.
  expect(workflow).toContain("branches: [tanya, main]");
});
