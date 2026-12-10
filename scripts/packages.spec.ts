import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  listPublishablePackages,
  listWorkspacePackages,
  publishArtifactDirectories,
  publishArtifactDirectory,
} from "./packages.ts";
import { collectTargetFiles } from "./update-elysia-version.ts";

const root = process.cwd();

interface Manifest {
  readonly name?: string;
  readonly private?: boolean;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly exports?: unknown;
  readonly sideEffects?: unknown;
}

async function readManifest(directory: string): Promise<Manifest> {
  return (await Bun.file(join(root, "packages", directory, "package.json")).json()) as Manifest;
}

async function readPackageDirectories(): Promise<string[]> {
  return (await readdir(join(root, "packages"), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();
}

/** The `@aponiajs/*` entries of a vite config's `neverBundle` array, if any. */
function readNeverBundle(viteConfig: string): readonly string[] | undefined {
  const match = /neverBundle:\s*\[([\s\S]*?)\]/m.exec(viteConfig);
  if (match === null) {
    return undefined;
  }
  return [...(match[1] as string).matchAll(/"(@aponiajs\/[^"]+)"/g)].map(
    (entry) => entry[1] as string,
  );
}

describe("workspace package list", () => {
  test("derives every package from the filesystem, publishable or not", async () => {
    const packages = await listWorkspacePackages(root);
    const publishable = await listPublishablePackages(root);

    expect(packages).toHaveLength(41);
    expect(publishable).toHaveLength(40);
    expect(packages.map((workspacePackage) => workspacePackage.directory)).toEqual(
      await readPackageDirectories(),
    );
    expect(packages.map((workspacePackage) => workspacePackage.directory).toSorted()).toEqual(
      packages.map((workspacePackage) => workspacePackage.directory),
    );
    expect(publishable.every((workspacePackage) => !workspacePackage.isPrivate)).toBe(true);
    expect(
      packages.find((workspacePackage) => workspacePackage.directory === "aponiajs"),
    ).toMatchObject({ name: "aponiajs", isPrivate: true });
  });

  test("publishes the compiler before the core that depends on it", () => {
    const compiler = publishArtifactDirectory("compiler");
    const core = publishArtifactDirectory("core");
    const common = publishArtifactDirectory("common");

    expect(compiler).toBe("01a-compiler");
    expect(common).toBe("01-common");
    expect((compiler as string) < (core as string)).toBe(true);
    const ordered: readonly string[] = Object.values(publishArtifactDirectories).toSorted();
    expect(ordered.indexOf(compiler as string)).toBeLessThan(ordered.indexOf(core as string));
    expect(ordered[0]).toBe("01-common");
  });

  test("workflow mkdir and pack lists equal the publishable set", async () => {
    const publishable = await listPublishablePackages(root);
    const directories = publishable.map((workspacePackage) => workspacePackage.directory).sort();
    const artifactNames = Object.values(publishArtifactDirectories).sort();

    for (const workflow of ["publish.yml", "canary.yml"]) {
      const text = await Bun.file(join(root, ".github/workflows", workflow)).text();
      const artifact = workflow === "publish.yml" ? "release-artifacts" : "canary-artifacts";

      const mkdir = new RegExp(`mkdir -p ${artifact}/\\{([^}]+)\\}`).exec(text);
      if (mkdir === null) {
        throw new Error(`${workflow} must create one folder per artifact`);
      }
      expect(mkdir[1].split(",").sort()).toEqual(artifactNames);

      const packed = [
        ...text.matchAll(
          /bun pm pack --cwd packages\/([a-z0-9-]+) --destination "\$GITHUB_WORKSPACE\/[^"]+\/([^"]+)"/g,
        ),
      ];
      expect(packed.map((match) => match[1]).sort()).toEqual(directories);
      for (const match of packed) {
        const directory = match[1] as string;
        const artifactDirectory = match[2] as string;
        const expected = publishArtifactDirectory(directory);
        if (expected === undefined) {
          throw new Error(`${workflow} has no artifact directory for ${directory}`);
        }
        expect(
          artifactDirectory,
          `${workflow} packs ${directory} into its artifact directory`,
        ).toBe(expected);
      }
    }
  });

  test("collectTargetFiles covers every workspace manifest", async () => {
    const files = await collectTargetFiles(root);
    const packages = await listWorkspacePackages(root);

    for (const workspacePackage of packages) {
      expect(files).toContain(workspacePackage.manifestPath);
    }

    // Every manifest that mentions Elysia must be a target, so a package
    // that starts pinning it is never missed because a list was not updated.
    const mentioningElysia: string[] = [];
    for (const workspacePackage of packages) {
      const manifest = await readManifest(workspacePackage.directory);
      const sections = [manifest.dependencies, manifest.peerDependencies, manifest.devDependencies];
      if (sections.some((section) => section !== undefined && "elysia" in section)) {
        mentioningElysia.push(workspacePackage.manifestPath);
      }
    }
    expect(mentioningElysia.length).toBeGreaterThan(9);
    for (const path of mentioningElysia) {
      expect(files).toContain(path);
    }
  });

  test("the shared paths map covers every publishable name and matches the vite aliases", async () => {
    const base = (await Bun.file(join(root, "tsconfig.base.json")).json()) as {
      readonly compilerOptions?: { readonly paths?: Readonly<Record<string, readonly string[]>> };
    };
    const paths = Object.keys(base.compilerOptions?.paths ?? {});
    const viteConfig = await Bun.file(join(root, "vite.config.ts")).text();
    const aliases = [...viteConfig.matchAll(/"(@aponiajs\/[^"]+)": new URL\(/g)].map(
      (match) => match[1] as string,
    );

    expect([...paths].sort()).toEqual([...aliases].sort());

    const publishable = await listPublishablePackages(root);
    for (const workspacePackage of publishable) {
      if (workspacePackage.name.startsWith("@aponiajs/")) {
        expect(paths, workspacePackage.name).toContain(workspacePackage.name);
      }
    }
  });
});

describe("listWorkspacePackages edge cases", () => {
  const temporaryDirectories: string[] = [];

  afterEach(async () => {
    await Promise.all(
      temporaryDirectories
        .splice(0)
        .map((directory) => rm(directory, { recursive: true, force: true })),
    );
  });

  async function createTemporaryWorkspace(): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), "aponia-packages-"));
    temporaryDirectories.push(directory);
    return directory;
  }

  test("returns an empty list for a workspace with no packages directory", async () => {
    const workspace = await createTemporaryWorkspace();

    expect(await listWorkspacePackages(workspace)).toEqual([]);
  });

  test("rethrows a failure that is not a missing packages directory", async () => {
    const workspace = await createTemporaryWorkspace();
    await writeFile(join(workspace, "packages"), "not a directory\n");

    expect(listWorkspacePackages(workspace)).rejects.toThrow(
      expect.objectContaining({ code: "ENOTDIR" }),
    );
  });

  test("skips entries that are not directories", async () => {
    const workspace = await createTemporaryWorkspace();
    await mkdir(join(workspace, "packages", "sample"), { recursive: true });
    await writeFile(
      join(workspace, "packages", "sample", "package.json"),
      JSON.stringify({ name: "@aponiajs/sample" }),
    );
    await writeFile(join(workspace, "packages", "notes.md"), "# not a package\n");

    expect(await listWorkspacePackages(workspace)).toEqual([
      {
        directory: "sample",
        name: "@aponiajs/sample",
        manifestPath: "packages/sample/package.json",
        isPrivate: false,
      },
    ]);
  });

  test("refuses a manifest that declares no name", async () => {
    const workspace = await createTemporaryWorkspace();
    await mkdir(join(workspace, "packages", "nameless"), { recursive: true });
    await writeFile(
      join(workspace, "packages", "nameless", "package.json"),
      JSON.stringify({ private: true }),
    );

    expect(listWorkspacePackages(workspace)).rejects.toThrow(
      "packages/nameless/package.json must declare a package name.",
    );
  });
});

describe("packaging declarations", () => {
  test("neverBundle lists only declared workspace dependencies, and all of them", async () => {
    const packages = await listWorkspacePackages(root);
    for (const workspacePackage of packages) {
      const vitePath = join(root, "packages", workspacePackage.directory, "vite.config.ts");
      if (!(await Bun.file(vitePath).exists())) {
        continue;
      }
      const neverBundle = readNeverBundle(await Bun.file(vitePath).text());
      if (neverBundle === undefined) {
        continue;
      }
      const manifest = await readManifest(workspacePackage.directory);
      const runtime = { ...manifest.dependencies, ...manifest.peerDependencies };
      const declared = { ...runtime, ...manifest.devDependencies };
      for (const entry of neverBundle) {
        expect(
          Object.hasOwn(declared, entry),
          `${workspacePackage.name} neverBundle ${entry}`,
        ).toBe(true);
      }
      for (const entry of Object.keys(runtime)) {
        if (entry.startsWith("@aponiajs/")) {
          expect(neverBundle, `${workspacePackage.name} must not bundle ${entry}`).toContain(entry);
        }
      }
    }

    const mcp = await readManifest("mcp");
    expect(mcp.dependencies).toMatchObject({ "@aponiajs/core": "workspace:*" });
  });

  test("no source file imports a workspace package it does not declare", async () => {
    const packages = await listWorkspacePackages(root);
    const manifests = new Map<string, Manifest>();
    for (const workspacePackage of packages) {
      manifests.set(workspacePackage.directory, await readManifest(workspacePackage.directory));
    }

    // Reads the import declarations out of one source file with statement
    // patterns over text stripped of comments and template literals, so a
    // name that only appears in a comment, a JSDoc example, or a
    // generated-code template literal is not mistaken for an import. The
    // TypeScript compiler API is not available here: the workspace pins
    // TypeScript 7, whose package entry exposes no classic compiler API.
    // A type-only import needs the package declared somewhere; a value
    // import in shipped source needs it as a runtime dependency, while a
    // spec may read it from devDependencies.
    function readImports(text: string): readonly { name: string; typeOnly: boolean }[] {
      const stripped = text
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/\/\/[^\n]*/g, " ")
        .replace(/`(?:\\.|[^`\\])*`/g, " ");
      const imports: { name: string; typeOnly: boolean }[] = [];
      const fromPattern =
        /(?:^|[;{}])\s*(import|export)\b[^;]{0,800}?from\s+["'](@aponiajs\/[^"']+)["']/g;
      for (const match of stripped.matchAll(fromPattern)) {
        const clause = match[0].slice(
          match[0].indexOf(match[1] as string) + (match[1] as string).length,
        );
        const specifiers = /{([^}]*)}:?\s*$/.exec(clause)?.[1] ?? clause;
        const typeOnly =
          /^\s*type\b/.test(clause) ||
          (specifiers.includes("{") === false &&
            specifiers
              .split(",")
              .map((part) => part.trim())
              .filter((part) => part.length > 0)
              .every((part) => part.startsWith("type ")));
        imports.push({ name: match[2] as string, typeOnly });
      }
      const barePattern = /(?:^|[;{}])\s*import\s+["'](@aponiajs\/[^"']+)["']/g;
      for (const match of stripped.matchAll(barePattern)) {
        imports.push({ name: match[1] as string, typeOnly: false });
      }
      const dynamicPattern = /import\(\s*["'](@aponiajs\/[^"']+)["']\s*\)/g;
      for (const match of stripped.matchAll(dynamicPattern)) {
        imports.push({ name: match[1] as string, typeOnly: false });
      }
      return imports;
    }

    for (const workspacePackage of packages) {
      const source = new Bun.Glob("src/**/*.ts");
      for await (const relative of source.scan({
        cwd: join(root, "packages", workspacePackage.directory),
      })) {
        if (relative.endsWith(".d.ts")) {
          continue;
        }
        const text = await Bun.file(
          join(root, "packages", workspacePackage.directory, relative),
        ).text();
        const manifest = manifests.get(workspacePackage.directory) as Manifest;
        const runtime = { ...manifest.dependencies, ...manifest.peerDependencies };
        const declared = { ...runtime, ...manifest.devDependencies };
        const isTestFile = relative.endsWith(".spec.ts") || relative.includes("/test/");
        for (const imported of readImports(text)) {
          const allowed = imported.typeOnly || isTestFile ? declared : runtime;
          expect(
            Object.hasOwn(allowed, imported.name),
            `${workspacePackage.directory}/${relative} imports undeclared ${imported.name}`,
          ).toBe(true);
        }
      }
    }
  });

  test("manifests carry a types condition and sideEffects false, except common", async () => {
    const publishable = await listPublishablePackages(root);
    for (const workspacePackage of publishable) {
      const manifest = await readManifest(workspacePackage.directory);
      const exportsMap = manifest.exports as
        | Record<string, string | { readonly types?: string; readonly default?: string }>
        | undefined;

      if (workspacePackage.directory === "create-aponia") {
        expect(exportsMap?.["."]).toBeUndefined();
      } else {
        const entry = exportsMap?.["."];
        expect(typeof entry, `${workspacePackage.name} "." export`).toBe("object");
        if (typeof entry === "object") {
          const expectedTypes =
            entry.default === "./dist/index.js" ? "./dist/index.d.ts" : "./dist/index.d.mts";
          expect(entry.types, `${workspacePackage.name} types`).toBe(expectedTypes);
          expect(entry.default).toMatch(/^\.\/dist\/index\.(mjs|js)$/);
        }
      }
      if (workspacePackage.directory === "platform-elysia") {
        const register = exportsMap?.["./register"] as
          | { readonly types?: string; readonly default?: string }
          | undefined;
        expect(register).toEqual({
          types: "./dist/register.d.mts",
          default: "./dist/register.mjs",
        });
      }

      if (workspacePackage.name === "@aponiajs/common") {
        expect("sideEffects" in manifest).toBe(false);
      } else {
        expect(manifest.sideEffects, `${workspacePackage.name} sideEffects`).toBe(false);
      }
    }
  });

  test("the pack generator's customExports match the committed manifests", async () => {
    const publishable = await listPublishablePackages(root);
    for (const workspacePackage of publishable) {
      const vitePath = join(root, "packages", workspacePackage.directory, "vite.config.ts");
      if (!(await Bun.file(vitePath).exists())) {
        continue;
      }
      const viteConfig = await Bun.file(vitePath).text();
      if (!viteConfig.includes("customExports")) {
        continue;
      }
      const manifest = await readManifest(workspacePackage.directory);
      const exportsMap = manifest.exports as Record<string, unknown>;
      for (const subpath of [".", "./register"]) {
        const match = new RegExp(
          `"${subpath.replace(".", "\\.")}": \\{ types: "([^"]+)", default: "([^"]+)" \\}`,
        ).exec(viteConfig);
        if (match === null) {
          continue;
        }
        expect(exportsMap[subpath], `${workspacePackage.name} ${subpath}`).toEqual({
          types: match[1],
          default: match[2],
        });
      }
    }
  });
});
