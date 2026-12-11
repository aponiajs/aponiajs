import { lstat, mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { $ } from "bun";
import { ts } from "ts-morph";
import type { LoadedCliConfiguration } from "../interfaces/cli-configuration.interface.ts";
import type {
  GenerateSchematicOptions,
  GenerateSchematicResult,
} from "../interfaces/schematic.interface.ts";
import { createComponentNames } from "./component-names.ts";
import { resolveInside } from "./project-configuration.ts";
import { generateProject } from "./project-generator.ts";

type JsonObject = Readonly<Record<string, unknown>>;

interface WorkspaceFile {
  readonly content: string;
  readonly mode: number;
}

interface RootUpdate {
  readonly path: string;
  readonly before: WorkspaceFile | undefined;
  readonly after: WorkspaceFile;
}

interface OriginalApplication {
  readonly name: string;
  readonly root: string;
  readonly sourceRoot: string;
  readonly entryFile: string;
  readonly directories: readonly string[];
  readonly files: ReadonlyMap<string, WorkspaceFile>;
}

export async function generateApplication(
  projectRoot: string,
  name: string,
  options: GenerateSchematicOptions,
  loaded: LoadedCliConfiguration,
): Promise<GenerateSchematicResult> {
  const appRoot = join("apps", name);
  const appsDirectory = join(projectRoot, "apps");
  const project = {
    name,
    cwd: appsDirectory,
    skipInstall: true,
    skipGit: true,
    skipSkills: true,
    strict: options.strict ?? true,
  } as const;
  const plan = await generateProject({ ...project, dryRun: true });
  await checkDirectory(appsDirectory);
  const manifestFile = await readWorkspaceFile(join(projectRoot, "package.json"));
  const manifest =
    manifestFile === undefined
      ? { name: "workspace", private: true, type: "module" }
      : readObject(manifestFile.content, "package.json");
  const configFile =
    loaded.source === "defaults"
      ? undefined
      : await readWorkspaceFile(join(projectRoot, loaded.source));
  const config = configFile === undefined ? {} : readObject(configFile.content, loaded.source);
  const original = await planOriginalApplication(projectRoot, manifest, config, loaded, {
    manifest: manifestFile,
    config: configFile,
  });
  const projects = loaded.configuration.projects ?? {};
  if (original?.name === name || Object.hasOwn(projects, name)) {
    throw new Error(`Project "${name}" already exists.`);
  }
  if (original && Object.hasOwn(projects, original.name)) {
    throw new Error(`Project "${original.name}" already exists.`);
  }
  for (const target of [appRoot, ...(original ? [original.root] : [])]) {
    if (await pathInfo(join(projectRoot, target))) {
      throw new Error(`Target directory "${target}" already exists.`);
    }
  }
  if (original) {
    await assertRelativeImports(projectRoot, original);
  }

  const generateOptions = objectValue(config.generateOptions);
  const baseDir = generateOptions.baseDir;
  const originalBaseDir =
    original && typeof baseDir === "string" ? rebasePath(baseDir, original) : baseDir;
  const nextConfig = {
    collection: "@aponiajs/schematics",
    sourceRoot: "src",
    entryFile: "main",
    language: "ts",
    compilerOptions: { deleteOutDir: true },
    ...config,
    ...(original && {
      root: original.root,
      sourceRoot: join(original.root, original.sourceRoot),
      compilerOptions: {
        ...objectValue(config.compilerOptions),
        tsConfigPath: join(original.root, "tsconfig.app.json"),
      },
      generateOptions: {
        ...generateOptions,
        baseDir: baseDir === originalBaseDir ? baseDir : undefined,
      },
    }),
    monorepo: true,
    projects: {
      ...projects,
      ...(original && {
        [original.name]: {
          ...applicationConfig(original.root, original.sourceRoot, original.entryFile),
          ...(originalBaseDir !== baseDir && { generateOptions: { baseDir: originalBaseDir } }),
        },
      }),
      [name]: applicationConfig(appRoot, "src", "main"),
    },
  };
  const workspaces = manifest.workspaces ?? [];
  if (!Array.isArray(workspaces) || workspaces.some((pattern) => typeof pattern !== "string")) {
    throw new Error('The package.json "workspaces" field must contain workspace patterns.');
  }
  const updates: RootUpdate[] = [
    {
      path: "package.json",
      before: manifestFile,
      after: workspaceFile(
        json({
          ...manifest,
          ...(original && { scripts: workspaceScripts(objectValue(manifest.scripts), original) }),
          workspaces: [...new Set<string>([...workspaces, "apps/*"])].toSorted(),
        }),
        manifestFile,
      ),
    },
    {
      path: "aponia-cli.json",
      before: loaded.source === "aponia-cli.json" ? configFile : undefined,
      after: workspaceFile(json(nextConfig), configFile),
    },
  ];
  for (const path of ["tsconfig.json", "tsconfig.build.json"]) {
    const before = await readWorkspaceFile(join(projectRoot, path));
    if (before === undefined) {
      if (path === "tsconfig.json") {
        updates.push({ path, before, after: workspaceFile(json({ compilerOptions: {} })) });
      }
    } else if (original) {
      const after = rebaseTsconfig(path, before.content, original);
      if (after !== before.content) {
        updates.push({ path, before, after: workspaceFile(after, before) });
      }
    }
  }

  const changes = [
    ...plan.files.map((file) => ({ kind: "CREATE" as const, path: join(appRoot, file) })),
    { kind: "CREATE" as const, path: join(appRoot, "tsconfig.app.json") },
    ...(original
      ? [...original.directories, ...original.files.keys()].map((path) => ({
          kind: "CREATE" as const,
          path: join(original.root, path),
        }))
      : []),
    ...updates.map(({ path, before }) => ({
      kind: before === undefined ? ("CREATE" as const) : ("UPDATE" as const),
      path,
    })),
  ];
  if (!options.dryRun) {
    await mkdir(appsDirectory, { recursive: true });
    const generated = await generateProject(project);
    try {
      const tsconfig = join(generated.projectDirectory, "tsconfig.json");
      const appTsconfig = readObject(await Bun.file(tsconfig).text(), "tsconfig.json");
      await Bun.write(
        join(generated.projectDirectory, "tsconfig.app.json"),
        json({
          extends: "../../tsconfig.json",
          ...appTsconfig,
        }),
      );
      await Bun.write(tsconfig, json({ extends: "./tsconfig.app.json" }));
      await applyWorkspaceUpdates(projectRoot, updates, original);
    } catch (error) {
      await rm(generated.projectDirectory, { recursive: true });
      throw error;
    }
  }
  return { dryRun: options.dryRun, changes };
}

async function planOriginalApplication(
  projectRoot: string,
  manifest: JsonObject,
  config: JsonObject,
  { configuration }: LoadedCliConfiguration,
  sourceFiles: {
    readonly manifest: WorkspaceFile | undefined;
    readonly config: WorkspaceFile | undefined;
  },
): Promise<OriginalApplication | undefined> {
  if (
    (configuration.root && configuration.root !== ".") ||
    !configuration.sourceRoot ||
    !configuration.entryFile
  ) {
    return undefined;
  }
  const source = resolveInside(projectRoot, configuration.sourceRoot);
  const sourceRoot = relative(projectRoot, source);
  if (isInside(sourceRoot, "apps") || isInside(sourceRoot, "libs")) {
    return undefined;
  }
  const entryFile = configuration.entryFile;
  const entryName = /\.[cm]?[jt]s$/.test(entryFile) ? entryFile : `${entryFile}.ts`;
  const entry = resolveInside(
    source,
    isInside(entryName, sourceRoot) ? relative(sourceRoot, entryName) : entryName,
  );
  if (!(await pathInfo(entry))?.isFile()) {
    return undefined;
  }
  if (
    sourceRoot === "" ||
    ["node_modules", ".git", ".github"].some((dir) => isInside(sourceRoot, dir))
  ) {
    throw new Error(
      `Cannot move the application from the workspace source root "${configuration.sourceRoot}". Configure a dedicated source directory first.`,
    );
  }
  const name = createComponentNames(
    basename(typeof manifest.name === "string" ? manifest.name : basename(projectRoot)),
  ).fileName;
  const root = join("apps", name);
  const directories: string[] = [];
  for (const directory of ["scripts", "test", "dist", sourceRoot]) {
    const path = join(projectRoot, directory);
    if (
      !directories.some((parent) => isInside(directory, parent)) &&
      (await checkDirectory(path))
    ) {
      if ((await realpath(path)) !== join(await realpath(projectRoot), directory)) {
        throw new Error(`Cannot move "${directory}" through a symbolic link.`);
      }
      directories.push(directory);
    }
  }
  const tsconfig = json({
    extends: "../../tsconfig.json",
    include: [sourceRoot, "scripts", "test"],
  });
  const files = new Map([
    [
      "package.json",
      workspaceFile(
        json({
          private: true,
          name: `@${name}/app`,
          type: manifest.type,
          scripts: objectValue(manifest.scripts),
        }),
        sourceFiles.manifest,
      ),
    ],
    [
      "aponia-cli.json",
      workspaceFile(
        json({ ...config, root: undefined, projects: undefined, monorepo: false }),
        sourceFiles.config,
      ),
    ],
    ["tsconfig.json", workspaceFile(json({ extends: "./tsconfig.app.json" }))],
    ["tsconfig.app.json", workspaceFile(tsconfig)],
    [
      "tsconfig.build.json",
      workspaceFile(
        json({
          extends: "./tsconfig.app.json",
          include: [sourceRoot],
          exclude: [`${sourceRoot}/**/*.spec.ts`],
        }),
      ),
    ],
  ]);
  const bunfig = await readWorkspaceFile(join(projectRoot, "bunfig.toml"));
  if (bunfig !== undefined) {
    files.set("bunfig.toml", { ...bunfig, mode: bunfig.mode & 0o600 });
  }
  return { name, root, sourceRoot, entryFile, directories, files };
}

async function assertRelativeImports(
  projectRoot: string,
  original: OriginalApplication,
): Promise<void> {
  const extensions = "*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
  const locations = ["", ...original.directories.filter((directory) => directory !== "dist")];
  for (const location of locations) {
    const pattern = location === "" ? extensions : `**/${extensions}`;
    const cwd = join(projectRoot, location);
    for await (const name of new Bun.Glob(pattern).scan({ cwd, followSymlinks: false })) {
      const path = join(cwd, name);
      const { importedFiles, referencedFiles } = ts.preProcessFile(
        await Bun.file(path).text(),
        true,
        true,
      );
      for (const { fileName } of [...importedFiles, ...referencedFiles]) {
        if (!fileName.startsWith("./") && !fileName.startsWith("../")) {
          continue;
        }
        const target = relative(projectRoot, resolve(dirname(path), fileName));
        const moves = original.directories.some((directory) => isInside(target, directory));
        if (moves !== (location !== "")) {
          throw new Error(
            `Moving the application would break the relative import "${fileName}" in "${relative(projectRoot, path)}". Move those files together or adjust the import before generating an app.`,
          );
        }
      }
    }
  }
}

function applicationConfig(root: string, source: string, entryFile: string): JsonObject {
  return {
    type: "application",
    root,
    entryFile,
    sourceRoot: join(root, source),
    compilerOptions: { tsConfigPath: join(root, "tsconfig.app.json") },
  };
}

function workspaceScripts(scripts: JsonObject, original: OriginalApplication): JsonObject {
  return Object.fromEntries(
    Object.entries(scripts).map(([name, command]) => {
      const runsFromApp =
        typeof command === "string" &&
        (/^bun (?:--inspect )?test(?:\s|$)/.test(command) ||
          command
            .split(/\s+/)
            .some((argument) =>
              original.directories.some((dir) =>
                isInside(argument.replace(/^["']|["']$/g, "").replace(/^\.[/\\]/, ""), dir),
              ),
            ));
      return [
        name,
        runsFromApp ? `bun run --cwd=${$.escape(original.root)} ${$.escape(name)}` : command,
      ];
    }),
  );
}

function rebaseTsconfig(path: string, content: string, original: OriginalApplication): string {
  const source = ts.parseJsonText(path, content);
  const config = source.statements[0]?.expression;
  if (!config || !ts.isObjectLiteralExpression(config)) {
    return content;
  }
  const edits = config.properties.flatMap((property) => {
    if (
      !ts.isPropertyAssignment(property) ||
      !ts.isStringLiteralLike(property.name) ||
      !["include", "exclude", "files"].includes(property.name.text) ||
      !ts.isArrayLiteralExpression(property.initializer)
    ) {
      return [];
    }
    return property.initializer.elements.filter(ts.isStringLiteralLike).map((value) => ({
      start: value.getStart(source),
      end: value.getEnd(),
      before: value.text,
      after: rebasePath(value.text, original),
    }));
  });
  for (const { start, end, before, after } of edits.reverse()) {
    if (before !== after) {
      content = `${content.slice(0, start)}${JSON.stringify(after)}${content.slice(end)}`;
    }
  }
  return content;
}

function rebasePath(path: string, original: OriginalApplication): string {
  const normalized = path.replace(/^\.\//, "");
  return original.directories.some((parent) => isInside(normalized, parent))
    ? join(original.root, normalized)
    : path;
}

function isInside(path: string, parent: string): boolean {
  return path === parent || path.startsWith(`${parent}${sep}`);
}

async function applyWorkspaceUpdates(
  projectRoot: string,
  updates: readonly RootUpdate[],
  original: OriginalApplication | undefined,
): Promise<void> {
  const scratch = await mkdtemp(join(projectRoot, ".aponia-app-"));
  const undo: (() => Promise<void>)[] = [];
  try {
    if (original) {
      const originalRoot = join(projectRoot, original.root);
      await mkdir(originalRoot);
      undo.push(() => rm(originalRoot, { recursive: true }));
      for (const [path, file] of original.files) {
        await writeWorkspaceFile(join(originalRoot, path), file);
      }
      for (const directory of original.directories) {
        const from = join(projectRoot, directory);
        const to = join(originalRoot, directory);
        await mkdir(dirname(to), { recursive: true });
        await rename(from, to);
        undo.push(() => rename(to, from));
      }
    }
    for (const { path, before, after } of updates) {
      const destination = join(projectRoot, path);
      const staged = join(scratch, path);
      const backup = `${staged}.original`;
      if (before !== undefined) {
        await writeWorkspaceFile(backup, before);
      }
      await writeWorkspaceFile(staged, after);
      await rename(staged, destination);
      undo.push(() => (before === undefined ? rm(destination) : rename(backup, destination)));
    }
  } catch (error) {
    for (const restore of undo.reverse()) {
      await restore();
    }
    await rm(scratch, { recursive: true });
    throw error;
  }
  await rm(scratch, { recursive: true });
}

function readObject(text: string, name: string): JsonObject {
  const parsed: unknown = JSON.parse(text);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`"${name}" must contain a JSON object.`);
  }
  return objectValue(parsed);
}

function objectValue(value: unknown): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function json(value: object): string {
  return `${JSON.stringify(value, undefined, 2)}\n`;
}

function workspaceFile(content: string, source?: WorkspaceFile): WorkspaceFile {
  return { content, mode: source?.mode ?? 0o644 };
}

function writeWorkspaceFile(path: string, { content, mode }: WorkspaceFile): Promise<void> {
  return writeFile(path, content, { flag: "wx", mode });
}

async function readWorkspaceFile(path: string): Promise<WorkspaceFile | undefined> {
  const info = await pathInfo(path);
  if (!info) {
    return undefined;
  }
  if (!info.isFile()) {
    throw new Error(`Expected "${path}" to be a regular file.`);
  }
  return { content: await Bun.file(path).text(), mode: info.mode & 0o777 };
}

async function checkDirectory(path: string): Promise<boolean> {
  const info = await pathInfo(path);
  if (info && !info.isDirectory()) {
    throw new Error(`Expected "${path}" to be a directory, not a file or symbolic link.`);
  }
  return info !== undefined;
}

async function pathInfo(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
    return undefined;
  }
}
