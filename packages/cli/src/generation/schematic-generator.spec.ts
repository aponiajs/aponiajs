import { afterEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readlink, rename, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  generateProject,
  generateSchematic,
  schematicNames,
  parseArguments,
  type GenerateSchematic,
} from "../index.ts";
import { aponiaVersion } from "../version.ts";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, {
        recursive: true,
        force: true,
      }),
    ),
  );
});

const expectedPrimaryFiles: Readonly<
  Record<
    Exclude<
      GenerateSchematic,
      "app" | "application" | "library" | "plugin" | "configuration" | "upgrade"
    >,
    string
  >
> = {
  class: "src/sample.ts",
  controller: "src/sample/sample.controller.ts",
  decorator: "src/sample.decorator.ts",
  filter: "src/sample.filter.ts",
  gateway: "src/sample.gateway.ts",
  guard: "src/sample.guard.ts",
  mcp: "src/sample/sample.tools.ts",
  interface: "src/sample.interface.ts",
  interceptor: "src/sample.interceptor.ts",
  middleware: "src/sample.middleware.ts",
  module: "src/sample/sample.module.ts",
  pipe: "src/sample.pipe.ts",
  provider: "src/sample.ts",
  resolver: "src/sample/sample.resolver.ts",
  resource: "src/sample/sample.module.ts",
  service: "src/sample/sample.service.ts",
};

test("supports the complete Nest generate schematic catalog and aliases", () => {
  expect(schematicNames).toEqual([
    "application",
    "app",
    "library",
    "plugin",
    "mcp",
    "class",
    "controller",
    "decorator",
    "filter",
    "gateway",
    "guard",
    "interface",
    "interceptor",
    "middleware",
    "module",
    "pipe",
    "provider",
    "resolver",
    "configuration",
    "resource",
    "service",
    "upgrade",
  ]);

  expect(parseArguments(["g", "co", "users", "--no-spec", "--flat"])).toMatchObject({
    command: "generate",
    schematic: "controller",
    name: "users",
    spec: false,
    flat: true,
  });
  expect(parseArguments(["generate", "router", "health"])).toMatchObject({
    command: "generate",
    schematic: "controller",
    name: "health",
  });
  expect(parseArguments(["g", "res", "users", "--type", "ws", "--no-crud"])).toMatchObject({
    command: "generate",
    schematic: "resource",
    type: "ws",
    crud: false,
  });
});

test.each([
  [["generate"], "Schematic name is required."],
  [["generate", "unknown", "sample"], 'Unknown schematic "unknown". Available schematics:'],
  [["generate", "service"], "Service name is required."],
  [["generate", "service", "users", "extra"], 'Unexpected argument "extra".'],
  [["generate", "resource", "users", "--type", "smtp"], 'Unknown resource transport "smtp".'],
] as const)("rejects invalid generate command arguments", (arguments_, message) => {
  expect(() => parseArguments(arguments_)).toThrow(message);
});

test.each([
  ["pipe", "pipe"],
  ["pi", "pipe"],
  ["middleware", "middleware"],
  ["mi", "middleware"],
] as const)("accepts %s as %s schematic", (alias, schematic) => {
  expect(parseArguments(["generate", alias, "sample"])).toMatchObject({
    command: "generate",
    schematic,
    name: "sample",
  });
});

test("generates resolvable pipe and middleware scaffolds", async () => {
  const projectRoot = await createProjectRoot("aponia-pipe-mw-");
  for (const schematic of ["pipe", "middleware"] as const) {
    await generateSchematic({
      command: "generate",
      schematic,
      name: "sample",
      dryRun: false,
      skipImport: false,
      crud: true,
      type: "rest",
      cwd: projectRoot,
    });
  }

  const pipe = await Bun.file(join(projectRoot, "src/sample.pipe.ts")).text();
  expect(pipe).toContain(
    'import { Injectable, type ArgumentMetadata, type PipeTransform } from "@aponiajs/common";',
  );
  expect(pipe).toContain("@Injectable()");
  expect(pipe).toContain("export class SamplePipe implements PipeTransform {");
  expect(pipe).toContain("transform(value: unknown, metadata: ArgumentMetadata): unknown {");

  const middleware = await Bun.file(join(projectRoot, "src/sample.middleware.ts")).text();
  expect(middleware).toContain(
    'import { Injectable, type AponiaMiddleware, type RouteContext } from "@aponiajs/common";',
  );
  expect(middleware).toContain("@Injectable()");
  expect(middleware).toContain("export class SampleMiddleware implements AponiaMiddleware {");
  expect(middleware).toContain(
    "use(context: RouteContext, next: () => Promise<unknown>): unknown {",
  );

  const module = await Bun.file(join(projectRoot, "src/app.module.ts")).text();
  expect(module).toContain('import { SamplePipe } from "./sample.pipe.ts";');
  expect(module).toContain('import { SampleMiddleware } from "./sample.middleware.ts";');
  expect(module).toContain("providers: [SamplePipe, SampleMiddleware]");
});

test("generates resolvable guard, interceptor, and filter scaffolds", async () => {
  const projectRoot = await createProjectRoot("aponia-enhancers-");
  for (const schematic of ["guard", "interceptor", "filter"] as const) {
    await generateSchematic({
      command: "generate",
      schematic,
      name: "access",
      dryRun: false,
      skipImport: false,
      crud: true,
      type: "rest",
      cwd: projectRoot,
    });
  }

  const guard = await Bun.file(join(projectRoot, "src/access.guard.ts")).text();
  expect(guard).toContain(
    'import { Injectable, type CanActivate, type ExecutionContext } from "@aponiajs/common";',
  );
  expect(guard).toContain("@Injectable()");
  expect(guard).toContain("export class AccessGuard implements CanActivate {");

  const interceptor = await Bun.file(join(projectRoot, "src/access.interceptor.ts")).text();
  expect(interceptor).toContain(
    'import { Injectable, type Interceptor, type ExecutionContext } from "@aponiajs/common";',
  );
  expect(interceptor).toContain("export class AccessInterceptor implements Interceptor {");

  const filter = await Bun.file(join(projectRoot, "src/access.filter.ts")).text();
  expect(filter).toContain(
    'import { Catch, Injectable, type ArgumentsHost, type ExceptionFilter } from "@aponiajs/common";',
  );
  expect(filter).toContain("@Catch()");
  expect(filter).toContain("export class AccessFilter implements ExceptionFilter {");

  const module = await Bun.file(join(projectRoot, "src/app.module.ts")).text();
  expect(module).toContain('import { AccessGuard } from "./access.guard.ts";');
  expect(module).toContain('import { AccessInterceptor } from "./access.interceptor.ts";');
  expect(module).toContain('import { AccessFilter } from "./access.filter.ts";');
  expect(module).toContain("providers: [AccessGuard, AccessInterceptor, AccessFilter]");
});

test("generates every component and resource schematic", async () => {
  for (const schematic of schematicNames) {
    if (
      schematic === "app" ||
      schematic === "application" ||
      schematic === "configuration" ||
      schematic === "upgrade" ||
      schematic === "library" ||
      schematic === "plugin"
    ) {
      continue;
    }

    const projectRoot = await createProjectRoot(`aponia-${schematic}-`);
    const result = await generateSchematic({
      command: "generate",
      schematic,
      name: "sample",
      dryRun: false,
      skipImport: false,
      crud: true,
      type: "rest",
      cwd: projectRoot,
    });

    const expectedFile = expectedPrimaryFiles[schematic];
    expect(result.changes.map((change) => change.path)).toContain(expectedFile);
    expect(await Bun.file(join(projectRoot, expectedFile)).exists()).toBe(true);
  }
});

test("generates a provider-registered WebSocket gateway", async () => {
  const projectRoot = await createProjectRoot("aponia-websocket-gateway-");
  await generateSchematic({
    command: "generate",
    schematic: "gateway",
    name: "events",
    dryRun: false,
    skipImport: false,
    crud: true,
    type: "ws",
    cwd: projectRoot,
  });

  const gateway = await Bun.file(join(projectRoot, "src/events.gateway.ts")).text();
  const gatewaySpec = await Bun.file(join(projectRoot, "src/events.gateway.spec.ts")).text();
  const module = await Bun.file(join(projectRoot, "src/app.module.ts")).text();

  expect(gateway).toBe(
    'import { WebSocketGateway } from "@aponiajs/common";\n\n@WebSocketGateway("/events")\nexport class EventsGateway {}\n',
  );
  expect(gatewaySpec).toContain('import { getWebSocketGatewayMetadata } from "@aponiajs/common";');
  expect(gatewaySpec).toContain(
    'expect(getWebSocketGatewayMetadata(EventsGateway)?.path).toBe("/events");',
  );
  expect(module).toContain('import { EventsGateway } from "./events.gateway.ts";');
  expect(module).toContain("providers: [EventsGateway]");
});

test("renders the built-in application starter for every module system", async () => {
  const projectRoot = await createProjectRoot("aponia-application-schematic-");

  for (const applicationType of [undefined, "esm", "cjs"] as const) {
    const result = await generateSchematic({
      command: "generate",
      schematic: "application",
      name: "demo-api",
      dryRun: true,
      skipImport: false,
      crud: false,
      type: "rest",
      ...(applicationType === undefined ? {} : { applicationType }),
      cwd: projectRoot,
    });

    expect(result.changes.map((change) => change.path)).toEqual(
      expect.arrayContaining(["demo-api/src/main.ts", "demo-api/src/app.module.ts"]),
    );
  }
});

const appGenerationOptions = {
  command: "generate",
  schematic: "app",
  name: "admin",
  dryRun: false,
  skipImport: false,
  crud: false,
  type: "rest",
} as const;

test("preserves restricted permissions on files rewritten or copied during app migration", async () => {
  const projectRoot = await createStandardApplication();
  const rootFiles = ["package.json", "aponia-cli.json", "tsconfig.build.json"];
  for (const path of rootFiles) {
    await chmod(join(projectRoot, path), 0o600);
  }

  await generateSchematic({ ...appGenerationOptions, cwd: projectRoot });

  for (const path of [
    ...rootFiles,
    "apps/storefront/package.json",
    "apps/storefront/aponia-cli.json",
  ]) {
    expect((await stat(join(projectRoot, path))).mode & 0o777, path).toBe(0o600);
  }
});

test("moves the original application on the first app generation and keeps it the default", async () => {
  const projectRoot = await createStandardApplication();
  const options = { ...appGenerationOptions, cwd: projectRoot };
  const manifest = Bun.file(join(projectRoot, "package.json"));
  const originalManifest = await manifest.text();
  const config = Bun.file(join(projectRoot, "aponia-cli.json"));
  const originalConfig = await config.text();
  const dryRun = await generateSchematic({ ...options, dryRun: true });
  expect(dryRun.changes).toContainEqual({ kind: "UPDATE", path: "aponia-cli.json" });
  expect(dryRun.changes).toContainEqual({ kind: "CREATE", path: "apps/storefront/src" });
  expect(await manifest.text()).toBe(originalManifest);
  expect(await config.text()).toBe(originalConfig);
  expect(await Bun.file(join(projectRoot, "src/custom.txt")).text()).toBe("keep this source asset");

  const result = await generateSchematic(options);
  expect(result.changes).toEqual(dryRun.changes);
  expect(await config.json()).toMatchObject({
    monorepo: true,
    root: "apps/storefront",
    sourceRoot: "apps/storefront/src",
    projects: {
      storefront: {
        type: "application",
        root: "apps/storefront",
        sourceRoot: "apps/storefront/src",
      },
      admin: { type: "application", root: "apps/admin", sourceRoot: "apps/admin/src" },
    },
  });
  expect(await manifest.json()).toMatchObject({
    name: "storefront",
    workspaces: ["apps/*"],
    scripts: { check: "vp check" },
    dependencies: { "@aponiajs/common": aponiaVersion },
  });
  expect(await Bun.file(join(projectRoot, "bunfig.toml")).text()).toBe(
    "# keep the workspace config\n",
  );
  expect((await stat(join(projectRoot, "apps/storefront/bunfig.toml"))).mode & 0o077).toBe(0);
  expect(await Bun.file(join(projectRoot, "tsconfig.build.json")).json()).toMatchObject({
    include: ["apps/storefront/src"],
  });
  expect(await Bun.file(join(projectRoot, "src/main.ts")).exists()).toBe(false);
  expect(await Bun.file(join(projectRoot, "apps/storefront/src/custom.txt")).text()).toBe(
    "keep this source asset",
  );
  expect(await Bun.file(join(projectRoot, "apps/storefront/test/app.e2e-spec.ts")).exists()).toBe(
    true,
  );
  expect(await Bun.file(join(projectRoot, "apps/admin/src/main.ts")).exists()).toBe(true);
  expect(await Bun.file(join(projectRoot, "apps/admin/tsconfig.app.json")).exists()).toBe(true);

  const started = Bun.spawnSync([process.execPath, "run", "start"], { cwd: projectRoot });
  expect(started.exitCode, started.stderr.toString()).toBe(0);
  expect(started.stdout.toString()).toContain("original app");
  const cli = Bun.spawnSync(
    [process.execPath, join(import.meta.dir, "../../bin/aponia.ts"), "start"],
    { cwd: projectRoot },
  );
  expect(cli.exitCode, cli.stderr.toString()).toBe(0);
  expect(cli.stdout.toString()).toContain("original app");
  await Bun.write(join(projectRoot, "apps/storefront/-entry.ts"), 'console.log("override");\n');
  const overridden = Bun.spawnSync(
    [process.execPath, join(import.meta.dir, "../../bin/aponia.ts"), "start", "--path=-entry.ts"],
    { cwd: projectRoot },
  );
  expect(overridden.exitCode, overridden.stderr.toString()).toBe(0);
  expect(overridden.stdout.toString()).toContain("override");

  await generateSchematic({ ...options, name: "reports" });
  const service = await generateSchematic({ ...options, schematic: "service", name: "orders" });
  expect(service.changes).toContainEqual({
    kind: "UPDATE",
    path: "apps/storefront/src/app.module.ts",
  });
  expect(await config.json()).toMatchObject({
    root: "apps/storefront",
    projects: { reports: { root: "apps/reports" } },
  });
});

test.each(["storefront", "admin"])("refuses a conflicting app path: %s", async (name) => {
  const projectRoot = await createStandardApplication();
  const config = Bun.file(join(projectRoot, "aponia-cli.json"));
  const originalConfig = await config.text();
  const existingPath = join(projectRoot, "apps", name, "keep.txt");
  await Bun.write(existingPath, "existing data");

  for (const dryRun of [true, false]) {
    expect(
      generateSchematic({ ...appGenerationOptions, dryRun, cwd: projectRoot }),
    ).rejects.toThrow("already exists");
  }
  expect(await config.text()).toBe(originalConfig);
  expect(await Bun.file(join(projectRoot, "src/custom.txt")).text()).toBe("keep this source asset");
  expect(await Bun.file(existingPath).text()).toBe("existing data");
});

test("refuses a symbolic link in place of the apps directory", async () => {
  const projectRoot = await createStandardApplication();
  await mkdir(join(projectRoot, "target"));
  await symlink("target", join(projectRoot, "apps"));

  expect(generateSchematic({ ...appGenerationOptions, cwd: projectRoot })).rejects.toThrow(
    "not a file or symbolic link",
  );
  expect(await Bun.file(join(projectRoot, "src/main.ts")).exists()).toBe(true);
  expect(await Bun.file(join(projectRoot, "target/admin/package.json")).exists()).toBe(false);
});

test("keeps existing apps, custom entry files, and source-relative test and build imports working", async () => {
  const projectRoot = await createStandardApplication();
  await rename(join(projectRoot, "src"), join(projectRoot, "server"));
  await Bun.write(join(projectRoot, "server/boot.ts"), 'console.log("custom entry");\n');
  await Bun.write(join(projectRoot, "server/value.ts"), 'export const value = "moved value";\n');
  await Bun.write(
    join(projectRoot, "scripts/build.ts"),
    'import { value } from "../server/value.ts";\nconsole.log(value);\n',
  );
  const inspect = Bun.file(join(projectRoot, "scripts/inspect.ts"));
  await Bun.write(inspect, (await inspect.text()).replaceAll("../src/", "../server/"));
  await Bun.write(
    join(projectRoot, "test/app.e2e-spec.ts"),
    'import { test, expect } from "bun:test";\nimport { value } from "../server/value.ts";\ntest("reads the same source", () => expect(value).toBe("moved value"));\n',
  );
  const config = Bun.file(join(projectRoot, "aponia-cli.json"));
  await Bun.write(
    config,
    JSON.stringify({
      sourceRoot: "server",
      entryFile: "boot",
      generateOptions: { baseDir: "server/features", spec: false },
      projects: {
        worker: { type: "application", root: "apps/worker", sourceRoot: "apps/worker/src" },
      },
    }),
  );
  await mkdir(join(projectRoot, "server/features"));
  await Bun.write(
    join(projectRoot, "server/features/feature.module.ts"),
    'import { Module } from "@aponiajs/common";\n@Module({})\nexport class FeatureModule {}\n',
  );
  await Bun.write(
    join(projectRoot, "apps/worker/src/main.ts"),
    'console.log("existing worker");\n',
  );
  const options = { ...appGenerationOptions, cwd: projectRoot };

  await generateSchematic(options);
  expect(await config.json()).toMatchObject({
    sourceRoot: "apps/storefront/server",
    entryFile: "boot",
    projects: {
      worker: { root: "apps/worker" },
      storefront: { sourceRoot: "apps/storefront/server", entryFile: "boot" },
    },
  });
  expect(await Bun.file(join(projectRoot, "apps/worker/src/main.ts")).text()).toContain(
    "existing worker",
  );
  for (const [arguments_, expected] of [
    [[join(import.meta.dir, "../../bin/aponia.ts"), "start"], "custom entry"],
    [["run", "build"], "moved value"],
    [["run", "test:e2e"], "1 pass"],
  ] as const) {
    const result = Bun.spawnSync([process.execPath, ...arguments_], { cwd: projectRoot });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect(result.stdout.toString() + result.stderr.toString()).toContain(expected);
  }
  const service = { ...options, schematic: "service", name: "orders" } as const;
  const defaults = await generateSchematic(service);
  expect(defaults.changes).toContainEqual({
    kind: "CREATE",
    path: "apps/storefront/server/features/orders/orders.service.ts",
  });
  const admin = await generateSchematic({ ...service, project: "admin" });
  expect(admin.changes).toContainEqual({
    kind: "CREATE",
    path: "apps/admin/src/orders/orders.service.ts",
  });
});

test.each([
  ["build.ts", "./src/main.ts"],
  ["src/custom.ts", "../vite.config.ts"],
])(
  "refuses to break a relative import across the workspace boundary: %s",
  async (filename, imported) => {
    const projectRoot = await createStandardApplication();
    await Bun.write(join(projectRoot, filename), `import ${JSON.stringify(imported)};\n`);
    expect(generateSchematic({ ...appGenerationOptions, cwd: projectRoot })).rejects.toThrow(
      "would break the relative import",
    );
    expect(await Bun.file(join(projectRoot, "src/main.ts")).exists()).toBe(true);
    expect(await Bun.file(join(projectRoot, "apps/admin/package.json")).exists()).toBe(false);
  },
);

async function createStandardApplication(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "aponia-app-migration-"));
  temporaryDirectories.push(directory);
  await generateProject({
    name: "storefront",
    cwd: directory,
    skipInstall: true,
    skipGit: true,
    skipSkills: true,
  });
  const projectRoot = join(directory, "storefront");
  await Bun.write(join(projectRoot, "src/main.ts"), 'console.log("original app");\n');
  await Bun.write(join(projectRoot, "src/custom.txt"), "keep this source asset");
  await Bun.write(join(projectRoot, "bunfig.toml"), "# keep the workspace config\n");
  await chmod(join(projectRoot, "bunfig.toml"), 0o600);
  return projectRoot;
}

test("generates application and library workspaces with synchronized dependencies", async () => {
  const projectRoot = await createProjectRoot("aponia-workspace-schematics-");

  await generateSchematic({
    command: "generate",
    schematic: "app",
    name: "admin-api",
    dryRun: false,
    skipImport: false,
    crud: true,
    type: "rest",
    skipInstall: true,
    cwd: projectRoot,
  });
  await generateSchematic({
    command: "generate",
    schematic: "library",
    name: "shared-utils",
    dryRun: false,
    skipImport: false,
    crud: true,
    type: "rest",
    skipInstall: true,
    cwd: projectRoot,
  });

  const applicationManifest = (await Bun.file(
    join(projectRoot, "apps/admin-api/package.json"),
  ).json()) as {
    readonly dependencies: Readonly<Record<string, string>>;
  };
  const libraryManifest = (await Bun.file(
    join(projectRoot, "libs/shared-utils/package.json"),
  ).json()) as {
    readonly dependencies: Readonly<Record<string, string>>;
  };

  expect(applicationManifest.dependencies["@aponiajs/common"]).toBe(aponiaVersion);
  expect(applicationManifest.dependencies["@aponiajs/platform-elysia"]).toBe(aponiaVersion);
  expect(libraryManifest.dependencies["@aponiajs/common"]).toBe(aponiaVersion);
});

test("generates a publishable library with exports, tests, and a library manifest", async () => {
  const projectRoot = await createProjectRoot("aponia-publishable-library-");

  await generateSchematic({
    command: "generate",
    schematic: "library",
    name: "widgets",
    dryRun: false,
    skipImport: false,
    crud: false,
    type: "rest",
    publish: true,
    skipInstall: true,
    cwd: projectRoot,
  });

  const directory = join(projectRoot, "libs/widgets");
  const manifest = (await Bun.file(join(directory, "package.json")).json()) as {
    readonly private?: boolean;
    readonly exports: Readonly<Record<string, unknown>>;
    readonly files: readonly string[];
    readonly publishConfig: Readonly<{ readonly access: string }>;
    readonly scripts: Readonly<Record<string, string>>;
  };
  const libraryManifest = (await Bun.file(join(directory, "aponia.library.json")).json()) as {
    readonly contractVersion: number;
    readonly name: string;
    readonly provides: readonly { readonly token: string }[];
  };

  expect(manifest.private).toBeUndefined();
  expect(manifest.exports["."]).toEqual({
    types: "./dist/index.d.mts",
    import: "./dist/index.mjs",
  });
  expect(manifest.files).toContain("aponia.library.json");
  expect(manifest.publishConfig).toEqual({ access: "public" });
  expect(manifest.scripts["test:vite-plus"]).toBe("vp test");
  expect(libraryManifest.contractVersion).toBe(1);
  expect(libraryManifest.name).toBe("widgets");
  expect(libraryManifest.provides.map((entry) => entry.token)).toEqual([
    "WidgetsModule",
    "WidgetsService",
    "WIDGETS_OPTIONS",
  ]);

  for (const file of [
    "README.md",
    "AGENTS.md",
    "CLAUDE.md",
    "GEMINI.md",
    "llms.txt",
    "tsconfig.json",
    "tsconfig.build.json",
    "vite.config.ts",
    "tests/widgets.test.ts",
    "tests-vp/widgets.conformance.ts",
  ]) {
    expect(await Bun.file(join(directory, file)).exists(), file).toBe(true);
  }
  expect(await readlink(join(directory, "CLAUDE.md"))).toBe("AGENTS.md");
  expect(await readlink(join(directory, "GEMINI.md"))).toBe("AGENTS.md");
});

test("registers controllers, providers, and feature modules in the nearest module", async () => {
  const projectRoot = await createProjectRoot("aponia-registration-");

  await generateSchematic({
    command: "generate",
    schematic: "controller",
    name: "users",
    dryRun: false,
    skipImport: false,
    crud: true,
    type: "rest",
    cwd: projectRoot,
  });
  await generateSchematic({
    command: "generate",
    schematic: "service",
    name: "users",
    dryRun: false,
    skipImport: false,
    crud: true,
    type: "rest",
    cwd: projectRoot,
  });
  await generateSchematic({
    command: "generate",
    schematic: "module",
    name: "billing",
    dryRun: false,
    skipImport: false,
    crud: true,
    type: "rest",
    cwd: projectRoot,
  });

  const moduleSource = await Bun.file(join(projectRoot, "src/app.module.ts")).text();
  expect(moduleSource).toContain('import { UsersController } from "./users/users.controller.ts";');
  expect(moduleSource).toContain('import { UsersService } from "./users/users.service.ts";');
  expect(moduleSource).toContain('import { BillingModule } from "./billing/billing.module.ts";');
  expect(moduleSource).toContain("controllers: [UsersController]");
  expect(moduleSource).toContain("providers: [UsersService]");
  expect(moduleSource).toContain("imports: [BillingModule]");
});

test("resource generates CRUD building blocks and registers its module", async () => {
  const projectRoot = await createProjectRoot("aponia-resource-");
  const result = await generateSchematic({
    command: "generate",
    schematic: "resource",
    name: "users",
    dryRun: false,
    skipImport: false,
    crud: true,
    type: "rest",
    cwd: projectRoot,
  });

  expect(result.changes.map((change) => change.path)).toEqual(
    expect.arrayContaining([
      "src/users/users.module.ts",
      "src/users/users.controller.ts",
      "src/users/users.controller.spec.ts",
      "src/users/users.service.ts",
      "src/users/users.service.spec.ts",
      "src/users/users.model.ts",
      "src/users/entities/user.entity.ts",
      "src/app.module.ts",
    ]),
  );
  expect(result.changes.map((change) => change.path)).not.toEqual(
    expect.arrayContaining([
      "src/users/dto/create-user.dto.ts",
      "src/users/dto/update-user.dto.ts",
    ]),
  );
  expect(await Bun.file(join(projectRoot, "src/users/dto")).exists()).toBe(false);
  expect(await Bun.file(join(projectRoot, "src/app.module.ts")).text()).toContain(
    "imports: [UsersModule],",
  );
  expect(result.changes.map((change) => change.path)).not.toContain("src/users/users.schema.ts");
  expect(await Bun.file(join(projectRoot, "src/users/users.schema.ts")).exists()).toBe(false);
});

test("REST CRUD resource uses separate validation model classes without DTO files", async () => {
  const projectRoot = await createProjectRoot("aponia-resource-model-");
  await generateSchematic({
    command: "generate",
    schematic: "resource",
    name: "users",
    dryRun: false,
    skipImport: false,
    crud: true,
    type: "rest",
    cwd: projectRoot,
  });

  const model = await Bun.file(join(projectRoot, "src/users/users.model.ts")).text();
  expect(model).toContain(
    'import { Validation, type InferValidatorOutput } from "@aponiajs/common";',
  );
  expect(model).toContain('import { t } from "elysia";');
  expect(model).toContain(
    "Validation models are metadata tokens for Elysia-validated plain objects",
  );
  expect(model).toContain("const createUserSchema = t.Object({");
  expect(model).toContain("@Validation(createUserSchema)");
  expect(model).toContain("export class CreateUser {}");
  expect(model).toContain(
    "export interface CreateUser extends InferValidatorOutput<typeof createUserSchema> {}",
  );
  expect(model).toContain("const updateUserSchema = t.Partial(createUserSchema);");
  expect(model).toContain("@Validation(updateUserSchema)");
  expect(model).toContain("export class UpdateUser {}");
  expect(model).toContain(
    "export interface UpdateUser extends InferValidatorOutput<typeof updateUserSchema> {}",
  );
  expect(model).toContain("const userParamsSchema = t.Object({");
  expect(model).toContain("@Validation(userParamsSchema)");
  expect(model).toContain("export class UserParams {}");
  expect(model).toContain(
    "export interface UserParams extends InferValidatorOutput<typeof userParamsSchema> {}",
  );
  expect(model).not.toContain("export const");
  expect(model).not.toContain("Route =");
  expect(model).not.toContain("Static<");

  const controller = await Bun.file(join(projectRoot, "src/users/users.controller.ts")).text();
  expect(controller).toContain(
    'import { Body, Controller, Delete, Get, Param, Patch, Post } from "@aponiajs/common";',
  );
  expect(controller).toContain(
    'import { CreateUser, UpdateUser, UserParams } from "./users.model.ts";',
  );
  expect(controller).toContain('@Post("/", { body: CreateUser })');
  expect(controller).toContain("create(@Body() input: CreateUser)");
  expect(controller).toContain('@Get(":id", { params: UserParams })');
  expect(controller).toContain("findOne(@Param() params: UserParams)");
  expect(controller).toContain('@Patch(":id", { params: UserParams, body: UpdateUser })');
  expect(controller).toContain("update(@Param() params: UserParams, @Body() input: UpdateUser)");
  expect(controller).toContain('@Delete(":id", { params: UserParams })');
  expect(controller).toContain("remove(@Param() params: UserParams)");
  expect(controller).not.toContain("Route");
  expect(controller).not.toContain("Dto");

  const service = await Bun.file(join(projectRoot, "src/users/users.service.ts")).text();
  expect(service).toContain('import type { CreateUser, UpdateUser } from "./users.model.ts";');
  expect(service).toContain("create(input: CreateUser): User");
  expect(service).toContain("const item = { id: crypto.randomUUID(), name: input.name };");
  expect(service).toContain("update(id: string, input: UpdateUser): User | undefined");
  expect(service).not.toContain("./dto/");

  expect(await Bun.file(join(projectRoot, "src/users/dto/create-user.dto.ts")).exists()).toBe(
    false,
  );
  expect(await Bun.file(join(projectRoot, "src/users/dto/update-user.dto.ts")).exists()).toBe(
    false,
  );

  expect(await Bun.file(join(projectRoot, "src/users/users.schema.ts")).exists()).toBe(false);
});

test("REST model preserves camel-case schema identifiers for compound resources", async () => {
  const projectRoot = await createProjectRoot("aponia-compound-resource-model-");
  await generateSchematic({
    command: "generate",
    schematic: "resource",
    name: "blog-posts",
    dryRun: false,
    skipImport: false,
    crud: true,
    type: "rest",
    cwd: projectRoot,
  });

  const model = await Bun.file(join(projectRoot, "src/blog-posts/blog-posts.model.ts")).text();
  expect(model).toContain("const blogPostParamsSchema = t.Object({");
  expect(model).toContain("@Validation(blogPostParamsSchema)");
  expect(model).toContain(
    "export interface BlogPostParams extends InferValidatorOutput<typeof blogPostParamsSchema> {}",
  );
  expect(model).not.toContain("blogpostParamsSchema");
});

test("resource keeps plain DTO classes for non-REST transports", async () => {
  const projectRoot = await createProjectRoot("aponia-resource-ws-");
  await generateSchematic({
    command: "generate",
    schematic: "resource",
    name: "users",
    dryRun: false,
    skipImport: false,
    crud: true,
    type: "ws",
    cwd: projectRoot,
  });

  expect(await Bun.file(join(projectRoot, "src/users/users.model.ts")).exists()).toBe(false);
  expect(await Bun.file(join(projectRoot, "src/users/dto/create-user.dto.ts")).text()).toContain(
    "export class CreateUserDto",
  );
  expect(await Bun.file(join(projectRoot, "src/users/dto/update-user.dto.ts")).text()).toContain(
    "export type UpdateUserDto = Partial<CreateUserDto>",
  );
  expect(await Bun.file(join(projectRoot, "src/users/users.service.ts")).text()).toContain(
    'import type { CreateUserDto } from "./dto/create-user.dto.ts";',
  );

  const gateway = await Bun.file(join(projectRoot, "src/users/users.gateway.ts")).text();
  const gatewaySpec = await Bun.file(join(projectRoot, "src/users/users.gateway.spec.ts")).text();
  const module = await Bun.file(join(projectRoot, "src/users/users.module.ts")).text();

  expect(gateway).toContain(
    'import { MessageBody, SubscribeMessage, WebSocketGateway } from "@aponiajs/common";',
  );
  expect(gateway).toContain('@WebSocketGateway("/users")');
  expect(gateway).toContain('@SubscribeMessage("users.create")');
  expect(gateway).toContain("create(@MessageBody() input: CreateUserDto)");
  expect(gateway).toContain('@SubscribeMessage("users.findAll")');
  expect(gateway).toContain('@SubscribeMessage("users.findOne")');
  expect(gateway).toContain('findOne(@MessageBody("id") id: string)');
  expect(gateway).toContain('@SubscribeMessage("users.update")');
  expect(gateway).toContain(
    'update(@MessageBody("id") id: string, @MessageBody("input") input: UpdateUserDto)',
  );
  expect(gateway).toContain('@MessageBody("input") input: UpdateUserDto');
  expect(gateway).toContain('@SubscribeMessage("users.remove")');
  expect(gatewaySpec).toContain(
    'expect(getWebSocketGatewayMetadata(UsersGateway)?.path).toBe("/users");',
  );
  expect(gatewaySpec).toContain('"users.findAll"');
  expect(module).toContain("providers: [UsersGateway, UsersService]");
});

test("REST resource without CRUD does not generate or import a model", async () => {
  const projectRoot = await createProjectRoot("aponia-resource-no-crud-");
  const result = await generateSchematic({
    command: "generate",
    schematic: "resource",
    name: "events",
    dryRun: false,
    skipImport: false,
    crud: false,
    type: "rest",
    cwd: projectRoot,
  });

  expect(result.changes.map((change) => change.path)).not.toContain("src/events/events.model.ts");
  expect(await Bun.file(join(projectRoot, "src/events/events.model.ts")).exists()).toBe(false);
  expect(await Bun.file(join(projectRoot, "src/events/dto")).exists()).toBe(false);
  expect(await Bun.file(join(projectRoot, "src/events/events.controller.ts")).text()).not.toContain(
    ".model.ts",
  );
});

test("resource honors transport and CRUD choices", async () => {
  const graphqlRoot = await createProjectRoot("aponia-graphql-resource-");
  await generateSchematic({
    command: "generate",
    schematic: "resource",
    name: "users",
    dryRun: false,
    skipImport: false,
    crud: true,
    type: "graphql-code-first",
    cwd: graphqlRoot,
  });

  expect(await Bun.file(join(graphqlRoot, "src/users/users.resolver.ts")).exists()).toBe(true);
  // A graphql resource is an unconnected scaffold: the resolver is emitted
  // beside the service, but the module registers only the service — a provider
  // the container built for a transport nobody mounted would run nowhere. The
  // file's own comment names the seam to connect (`GraphQLModule.register`).
  expect(await Bun.file(join(graphqlRoot, "src/users/users.resolver.ts")).text()).toContain(
    "graphql-code-first transport scaffold. This class is not registered anywhere",
  );
  expect(await Bun.file(join(graphqlRoot, "src/users/users.module.ts")).text()).toContain(
    "providers: [UsersService]",
  );
  expect(await Bun.file(join(graphqlRoot, "src/users/users.module.ts")).text()).not.toContain(
    "UsersResolver",
  );
  expect(await Bun.file(join(graphqlRoot, "src/users/dto/create-user.input.ts")).text()).toContain(
    "CreateUserInput",
  );
  expect(await Bun.file(join(graphqlRoot, "src/users/users.service.ts")).text()).toContain(
    "CreateUserInput",
  );

  const noCrudRoot = await createProjectRoot("aponia-no-crud-resource-");
  await generateSchematic({
    command: "generate",
    schematic: "resource",
    name: "events",
    dryRun: false,
    skipImport: false,
    crud: false,
    type: "ws",
    cwd: noCrudRoot,
  });

  expect(await Bun.file(join(noCrudRoot, "src/events/events.gateway.ts")).exists()).toBe(true);
  expect(await Bun.file(join(noCrudRoot, "src/events/events.gateway.ts")).text()).toContain(
    '@WebSocketGateway("/events")',
  );
  expect(await Bun.file(join(noCrudRoot, "src/events/dto")).exists()).toBe(false);
  expect(await Bun.file(join(noCrudRoot, "src/events/entities")).exists()).toBe(false);
  expect(await Bun.file(join(noCrudRoot, "src/events/events.service.ts")).text()).not.toContain(
    "findAll",
  );
});

test("project generate options override global defaults and CLI flags override both", async () => {
  const projectRoot = await createProjectRoot("aponia-generate-options-");
  await Bun.write(
    join(projectRoot, "aponia.json"),
    `${JSON.stringify(
      {
        generateOptions: { flat: true, spec: false },
        projects: {
          api: {
            sourceRoot: "apps/api/src",
            generateOptions: { flat: false, spec: { service: true } },
          },
        },
      },
      undefined,
      2,
    )}\n`,
  );
  await mkdir(join(projectRoot, "apps/api/src"), { recursive: true });
  await Bun.write(
    join(projectRoot, "apps/api/src/app.module.ts"),
    'import { Module } from "@aponiajs/common";\n\n@Module({})\nexport class AppModule {}\n',
  );

  await generateSchematic({
    command: "generate",
    schematic: "service",
    name: "users",
    dryRun: false,
    skipImport: false,
    project: "api",
    crud: true,
    type: "rest",
    cwd: projectRoot,
  });
  expect(
    await Bun.file(join(projectRoot, "apps/api/src/users/users.service.spec.ts")).exists(),
  ).toBe(true);

  await generateSchematic({
    command: "generate",
    schematic: "controller",
    name: "health",
    dryRun: false,
    flat: true,
    spec: true,
    skipImport: false,
    project: "api",
    crud: true,
    type: "rest",
    cwd: projectRoot,
  });
  expect(await Bun.file(join(projectRoot, "apps/api/src/health.controller.spec.ts")).exists()).toBe(
    true,
  );
});

test("dry-run reports changes without modifying files", async () => {
  const projectRoot = await createProjectRoot("aponia-schematic-dry-");
  const before = await Bun.file(join(projectRoot, "src/app.module.ts")).text();
  const result = await generateSchematic({
    command: "generate",
    schematic: "service",
    name: "reports",
    dryRun: true,
    skipImport: false,
    crud: true,
    type: "rest",
    cwd: projectRoot,
  });

  expect(result.dryRun).toBe(true);
  expect(result.changes.map((change) => change.path)).toContain("src/reports/reports.service.ts");
  expect(await Bun.file(join(projectRoot, "src/reports/reports.service.ts")).exists()).toBe(false);
  expect(await Bun.file(join(projectRoot, "src/app.module.ts")).text()).toBe(before);
});

test("refuses to overwrite an existing schematic file", async () => {
  const projectRoot = await createProjectRoot("aponia-existing-schematic-");
  const existingFile = join(projectRoot, "src/reports/reports.service.ts");
  await mkdir(join(projectRoot, "src/reports"), { recursive: true });
  await Bun.write(existingFile, "user content\n");

  expect(
    generateSchematic({
      command: "generate",
      schematic: "service",
      name: "reports",
      dryRun: false,
      skipImport: false,
      crud: true,
      type: "rest",
      cwd: projectRoot,
    }),
  ).rejects.toThrow('File "src/reports/reports.service.ts" already exists.');
  expect(await Bun.file(existingFile).text()).toBe("user content\n");
});

async function createProjectRoot(prefix: string): Promise<string> {
  const projectRoot = await mkdtemp(join(tmpdir(), prefix));
  temporaryDirectories.push(projectRoot);
  await mkdir(join(projectRoot, "src"), { recursive: true });
  await Bun.write(
    join(projectRoot, "aponia.json"),
    `${JSON.stringify({ sourceRoot: "src", generateOptions: { spec: true } }, undefined, 2)}\n`,
  );
  await Bun.write(
    join(projectRoot, "src/app.module.ts"),
    'import { Module } from "@aponiajs/common";\n\n@Module({})\nexport class AppModule {}\n',
  );
  return projectRoot;
}
