import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { AponiaFactory as ElysiaFactory } from "@aponiajs/platform-elysia";
import { AponiaFactory as HonoFactory } from "@aponiajs/platform-hono";
import { AponiaFactory as H3Factory } from "@aponiajs/platform-h3";
import { generateInvokers } from "./index.ts";

/**
 * The Wave 3 codegen track's acceptance criterion, against the real
 * applications: `aponia build` must cover every route of `examples/reference`
 * and `examples/basic` with a generated invoker, and each application booted
 * with `strictCodegen: true` and that artifact must answer on Elysia, Hono,
 * and H3.
 *
 * The build half copies the example's sources beside the workspace (as
 * `reference-aot-coverage.spec.ts` does) so the generated module resolves
 * `@aponiajs/*` from the workspace, then runs the real `generateInvokers`
 * over the copy. The boot half imports the copy's `AppModule` and generated
 * invokers and boots it on all three factories. `fastDispatch: false` keeps
 * every request on the mounted handlers, so the answers below are the
 * generated bindings' answers rather than the static table's: the table
 * compiles its own invoker and never consults the artifact.
 */

setDefaultTimeout(60_000);

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

/**
 * Copies one example's sources beside the workspace, generates its invokers
 * there, and returns the module and artifact the boots below consume.
 */
async function buildExample(name: string): Promise<{
  readonly AppModule: Parameters<typeof ElysiaFactory.create>[0];
  readonly invokers: NonNullable<Parameters<typeof ElysiaFactory.create>[1]>["invokers"];
}> {
  const sourceRoot = join(import.meta.dir, "..", "..", "..", "examples", name, "src");
  const directory = await mkdtemp(
    join(import.meta.dir, "..", "..", "..", "examples", name, "node_modules", ".aponia-strict-"),
  );
  temporaryDirectories.push(directory);
  await cp(sourceRoot, join(directory, "src"), {
    recursive: true,
    filter: (source) => !source.endsWith(".generated.ts") && !source.endsWith(".spec.ts"),
  });
  await Bun.write(
    join(directory, "aponia-cli.json"),
    `${JSON.stringify({ sourceRoot: "src" }, undefined, 2)}\n`,
  );

  const result = await generateInvokers({ cwd: directory, dryRun: false });
  expect(result.declined).toEqual([]);
  expect(result.routeMapDeclined).toEqual([]);

  const { controllerInvokerArtifact } = (await import(
    join(directory, "src", "invokers.generated.ts")
  )) as {
    controllerInvokerArtifact: NonNullable<Parameters<typeof ElysiaFactory.create>[1]>["invokers"];
  };
  const { AppModule } = (await import(join(directory, "src", "app.module.ts"))) as {
    AppModule: Parameters<typeof ElysiaFactory.create>[0];
  };
  return { AppModule, invokers: controllerInvokerArtifact };
}

type BootableApplication = {
  handle(request: Request): Promise<Response>;
  close(): Promise<void>;
};

/**
 * The three factories share a boot shape but not a type: Elysia's options
 * are its own interface (no `singlePassPipeline`), while Hono and H3 share
 * the common options. The cast below is the test's own seam, not a
 * framework claim — each factory is called with the options its own
 * interface accepts.
 */
type FactoryCreate = (
  root: Parameters<typeof ElysiaFactory.create>[0],
  options: Record<string, unknown>,
) => Promise<BootableApplication>;

const factories: readonly {
  readonly name: "Elysia" | "Hono" | "H3";
  readonly create: FactoryCreate;
}[] = [
  {
    name: "Elysia",
    create: (root, options) =>
      ElysiaFactory.create(
        root,
        options as Parameters<typeof ElysiaFactory.create>[1],
      ) as unknown as Promise<BootableApplication>,
  },
  {
    name: "Hono",
    create: (root, options) =>
      HonoFactory.create(
        root,
        options as Parameters<typeof HonoFactory.create>[1],
      ) as unknown as Promise<BootableApplication>,
  },
  {
    name: "H3",
    create: (root, options) =>
      H3Factory.create(
        root,
        options as Parameters<typeof H3Factory.create>[1],
      ) as unknown as Promise<BootableApplication>,
  },
];

for (const { name, create } of factories) {
  test(`strict code generation passes on the reference application (${name})`, async () => {
    const { AppModule, invokers } = await buildExample("reference");

    const application = await create(AppModule, {
      logger: false,
      strictCodegen: true,
      // Elysia mounts through its own compiler and takes no
      // `singlePassPipeline` option; the shared core bootstrap (Hono, H3)
      // runs the single-pass pipeline with the generated binding as the
      // handler stage. `strictCodegen` still applies on the Elysia path:
      // a route with no generated invoker is refused there too.
      ...(name === "Elysia" ? {} : { singlePassPipeline: true }),
      fastDispatch: false,
      invokers,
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
        body: JSON.stringify({
          email: "ada@example.com",
          password: "correct horse battery staple",
        }),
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

      const audit = await handle("/users/audit", { headers });
      expect(audit.status).toBe(200);
    } finally {
      await application.close();
    }
  });

  test(`strict code generation passes on the basic application (${name})`, async () => {
    const { AppModule, invokers } = await buildExample("basic");

    const application = await create(AppModule, {
      logger: false,
      strictCodegen: true,
      ...(name === "Elysia" ? {} : { singlePassPipeline: true }),
      fastDispatch: false,
      invokers,
    });

    try {
      const response = await application.handle(new Request("http://localhost/greetings"));
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("Hello, AponiaJS!");
    } finally {
      await application.close();
    }
  });
}

test("the reference build lowers its three dynamic registrations into DI plans", async () => {
  const sourceRoot = join(import.meta.dir, "..", "..", "..", "examples", "reference", "src");
  const directory = await mkdtemp(
    join(
      import.meta.dir,
      "..",
      "..",
      "..",
      "examples",
      "reference",
      "node_modules",
      ".aponia-strict-",
    ),
  );
  temporaryDirectories.push(directory);
  await cp(sourceRoot, join(directory, "src"), {
    recursive: true,
    filter: (source) => !source.endsWith(".generated.ts") && !source.endsWith(".spec.ts"),
  });
  await Bun.write(
    join(directory, "aponia-cli.json"),
    `${JSON.stringify({ sourceRoot: "src" }, undefined, 2)}\n`,
  );

  const result = await generateInvokers({ cwd: directory, dryRun: false });

  // The three `const` registrations in `infrastructure.ts` are sync literals,
  // each lowering to one value provider over `MODULE_OPTIONS_TOKEN`.
  expect(result.diPlans.map((plan) => plan.moduleClass).toSorted()).toEqual([
    "AuthModule",
    "DatabaseModule",
    "QueueModule",
  ]);
  expect(result.diPlans.every((plan) => plan.providers.length === 1)).toBe(true);
  expect(
    result.diPlans.every(
      (plan) =>
        plan.providers[0]?.kind === "value" && plan.providers[0].provide === "MODULE_OPTIONS_TOKEN",
    ),
  ).toBe(true);
});
