import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import {
  analyzeControllerRoutes,
  analyzeModuleDescriptors,
  collectSourceImports,
  countDescriptorCoverage,
  emitModuleDescriptors,
} from "./index.ts";
import type { DescriptorSourceFile } from "./index.ts";

/**
 * The Wave 3 descriptor track's acceptance criterion, against the real
 * reference application: `aponia build` must cover its routes with generated
 * descriptors instead of declining the modules that import dynamic
 * registrations, and an application booted from those descriptors must answer
 * exactly as one booted from its decorated classes.
 *
 * The reference application registers its infrastructure through exported
 * `const` bindings — `DatabaseModule.register(...)`, `AuthModule.register(...)`,
 * and `QueueModule.register(...)` in `examples/reference/src/infrastructure.ts`
 * — which is the form this track records. The analysis half reads the
 * application's own sources in place; the boot half copies them beside the
 * workspace (as `generated-descriptors.integration.spec.ts` does) so the
 * generated module resolves `@aponiajs/*` from the workspace.
 */

setDefaultTimeout(60_000);

const referenceRoot = join(import.meta.dir, "..", "..", "..", "examples", "reference", "src");
const frameworkVersion = (
  (await Bun.file(new URL("../../platform-elysia/package.json", import.meta.url)).json()) as {
    version: string;
  }
).version;
const provenance = Object.freeze({ framework: frameworkVersion, elysia: "1.4.30" });

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function readReferenceSources(): Promise<readonly DescriptorSourceFile[]> {
  const files: string[] = [];
  async function walk(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
      } else if (
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".generated.ts") &&
        !entry.name.endsWith(".spec.ts")
      ) {
        files.push(path);
      }
    }
  }
  await walk(referenceRoot);

  const analyzed: DescriptorSourceFile[] = [];
  for (const file of files.toSorted()) {
    const source = await readFile(file, "utf8");
    analyzed.push({
      file,
      imports: collectSourceImports(source, file),
      descriptors: analyzeModuleDescriptors(source, file),
      controllers: analyzeControllerRoutes(source, file),
    });
  }
  return analyzed;
}

test("covers all five reference routes with generated descriptors", async () => {
  const analyzed = await readReferenceSources();
  const modules = analyzed.flatMap((file) => file.descriptors.modules);
  const controllers = analyzed.flatMap((file) => file.controllers);
  const generatedPath = join(referenceRoot, "descriptors.generated.ts");
  const emitted = emitModuleDescriptors(analyzed, generatedPath, provenance);

  expect(emitted.declined).toEqual([]);
  expect(emitted.source).toContain("DatabaseModule.register({");
  expect(emitted.source).toContain("AuthModule.register({");
  expect(emitted.source).toContain("QueueModule.register({");

  // The three registrations the infrastructure file binds are recorded, not
  // dropped: the literal options are descriptor data the emitter replays.
  const dynamic = analyzed.flatMap((file) => file.descriptors.dynamicModules);
  expect(dynamic.map((binding) => binding.name).toSorted()).toEqual([
    "authModule",
    "databaseModule",
    "queueModule",
  ]);
  expect(dynamic.every((binding) => binding.registration.declineCode === undefined)).toBe(true);

  const coverage = countDescriptorCoverage({ modules, controllers, declined: emitted.declined });
  expect(coverage.totalRoutes).toBe(5);
  expect(coverage.coveredRoutes).toBe(5);
  expect(coverage.coverage).toBe(1);
  expect(coverage.coveredModules).toEqual(["AppModule", "UsersModule"]);
  expect(coverage.uncoveredRoutes).toEqual([]);
});

test("boots the reference application from its generated descriptors", async () => {
  const analyzed = await readReferenceSources();
  const generatedPath = join(referenceRoot, "descriptors.generated.ts");
  const emitted = emitModuleDescriptors(analyzed, generatedPath, provenance);
  if (emitted.source === undefined) {
    throw new Error(`The emitter declined every module: ${JSON.stringify(emitted.declined)}`);
  }
  expect(emitted.declined).toEqual([]);

  const directory = await mkdtemp(join(referenceRoot, "..", "node_modules", ".aponia-reference-"));
  temporaryDirectories.push(directory);
  await cp(referenceRoot, directory, {
    recursive: true,
    filter: (source) => !source.endsWith(".generated.ts") && !source.endsWith(".spec.ts"),
  });
  const generatedFile = join(directory, "descriptors.generated.ts");
  await writeFile(generatedFile, emitted.source);

  const { moduleDescriptorArtifact } = (await import(generatedFile)) as {
    moduleDescriptorArtifact: NonNullable<
      Parameters<typeof AponiaFactory.create>[1]
    >["descriptors"];
  };
  const { AppModule } = (await import(join(directory, "app.module.ts"))) as {
    AppModule: Parameters<typeof AponiaFactory.create>[0];
  };

  const application = await AponiaFactory.create(AppModule, {
    logger: false,
    health: true,
    descriptors: moduleDescriptorArtifact,
  });

  try {
    const handle = (path: string, init?: RequestInit): Promise<Response> =>
      Promise.resolve(application.handle(new Request(`http://localhost${path}`, init)));

    const ping = await handle("/public/ping");
    expect(ping.status).toBe(200);
    expect(await ping.json()).toEqual({ service: "aponia-reference" });

    expect((await handle("/users")).status).toBe(401);

    const login = await handle("/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "ada@example.com", password: "correct horse battery staple" }),
    });
    expect(login.status).toBe(200);
    const { token, user } = (await login.json()) as {
      token: string;
      user: { roles: readonly string[] };
    };
    expect(token.split(".")).toHaveLength(3);
    expect(user.roles).toEqual(["admin"]);

    const headers = { authorization: `Bearer ${token}` };
    const list = await handle("/users", { headers });
    expect(list.status).toBe(200);
    const users = (await list.json()) as readonly { email: string }[];
    expect(users.some((entry) => entry.email === "ada@example.com")).toBe(true);

    const created = await handle("/users", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        email: "grace@example.com",
        name: "Grace Hopper",
        password: "compiler-1952",
      }),
    });
    expect(created.status).toBeLessThan(300);

    // The audit record is written by a queued job, so the endpoint is polled
    // until the job has run instead of reaching for the queue service: the
    // CLI package does not depend on `@aponiajs/queue`, and the spec must not
    // import a workspace package its manifest does not declare.
    let records: readonly { type: string }[] = [];
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const audit = await handle("/users/audit", { headers });
      expect(audit.status).toBe(200);
      records = (await audit.json()) as readonly { type: string }[];
      if (records.some((record) => record.type === "user.created")) {
        break;
      }
      await Bun.sleep(100);
    }
    expect(records.some((record) => record.type === "user.created")).toBe(true);
  } finally {
    await application.close();
  }
});
