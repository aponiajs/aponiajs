import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { Controller, Get, Module } from "@aponiajs/common";
import { AponiaFactory } from "../packages/platform-elysia/src/index.ts";
import {
  checkExamplesStrictCodegen,
  denoTarget,
  devtoolsTarget,
  elysiaTarget,
  EXAMPLE_STRICT_CODEGEN_TARGETS,
  formatStrictCodegenResults,
  h3Target,
  honoTarget,
  nodeTarget,
  runCheckExamplesStrictCodegenEntry,
  type StrictCodegenTarget,
} from "./check-examples-strict-codegen.ts";

// Generating invokers for a real example is the same work the CLI's own
// strict-codegen spec does, so this file takes the same 60 s timeout.
setDefaultTimeout(60_000);

/** The fixture module the platform helpers import by path in tests. */
const fixturePath = "./strict-codegen-fixture.module.ts";

describe("example strictCodegen targets", () => {
  test("covers every example directory exactly once", async () => {
    const entries = await readdir(new URL("../examples/", import.meta.url), {
      withFileTypes: true,
    });
    const directories = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    const targets = EXAMPLE_STRICT_CODEGEN_TARGETS.map((target) => target.name).sort();

    expect(targets).toEqual(directories);
    expect(new Set(targets).size).toBe(targets.length);
  });

  test("names a real platform per target", () => {
    for (const target of EXAMPLE_STRICT_CODEGEN_TARGETS) {
      expect(["elysia", "hono", "h3", "node", "deno"]).toContain(target.platform);
    }
  });

  test("every target's module file exists", async () => {
    for (const target of EXAMPLE_STRICT_CODEGEN_TARGETS) {
      const modulePath = join(
        import.meta.dir,
        "..",
        "examples",
        target.name,
        "src",
        "app.module.ts",
      );
      expect(
        await Bun.file(modulePath).exists(),
        `${target.name} must have a module file at ${modulePath}`,
      ).toBe(true);
    }
    expect(
      await Bun.file(
        join(import.meta.dir, "..", "examples", "devtools", "src", "logger.ts"),
      ).exists(),
    ).toBe(true);
  });
});

describe("checkExamplesStrictCodegen", () => {
  @Controller("plain")
  class PlainController {
    @Get()
    read(): string {
      return "ok";
    }
  }

  @Module({ controllers: [PlainController] })
  class OneRouteModule {}

  @Module({})
  class NoRouteModule {}

  function elysiaFixture(
    name: string,
    module: typeof OneRouteModule | typeof NoRouteModule,
  ): StrictCodegenTarget {
    return Object.freeze({
      name,
      platform: "elysia",
      boot: (strict: boolean) =>
        AponiaFactory.create(module, {
          logger: false,
          ...(strict ? { strictCodegen: true } : {}),
        }),
    });
  }

  test("passes a module with no routes under strictCodegen", async () => {
    const results = await checkExamplesStrictCodegen([elysiaFixture("empty", NoRouteModule)]);

    expect(results).toEqual([
      {
        name: "empty",
        platform: "elysia",
        passed: true,
        reason: "boots under strictCodegen",
      },
    ]);
  });

  test("refuses a routed module under strictCodegen with UNSAFE_CODE_GENERATION", async () => {
    const results = await checkExamplesStrictCodegen([elysiaFixture("routed", OneRouteModule)]);

    expect(results).toHaveLength(1);
    expect(results[0]?.passed).toBe(false);
    expect(results[0]?.code).toBe("UNSAFE_CODE_GENERATION");
    expect(results[0]?.reason).toContain("refused under strictCodegen");
  });

  test("passes a real example under strictCodegen once its invokers are generated", async () => {
    const results = await checkExamplesStrictCodegen([
      elysiaTarget("basic", "../examples/basic/src/app.module.ts"),
    ]);

    expect(results).toEqual([
      {
        name: "basic",
        platform: "elysia",
        passed: true,
        reason: "boots under strictCodegen",
      },
    ]);
  });

  test("refuses the fixture module on every platform through the path helpers", async () => {
    const results = await checkExamplesStrictCodegen([
      elysiaTarget("fixture-elysia", fixturePath),
      honoTarget("fixture-hono", fixturePath),
      h3Target("fixture-h3", fixturePath),
      nodeTarget("fixture-node", fixturePath),
      denoTarget("fixture-deno", fixturePath),
    ]);

    expect(results).toHaveLength(5);
    for (const result of results) {
      expect(result.passed).toBe(false);
      expect(result.code).toBe("UNSAFE_CODE_GENERATION");
    }
    expect(results.map((result) => result.platform)).toEqual([
      "elysia",
      "hono",
      "h3",
      "node",
      "deno",
    ]);
  });

  test("refuses the fixture module through the devtools factory helper", async () => {
    const results = await checkExamplesStrictCodegen([devtoolsTarget(fixturePath, fixturePath)]);

    expect(results).toHaveLength(1);
    expect(results[0]?.name).toBe("devtools");
    expect(results[0]?.passed).toBe(false);
    expect(results[0]?.code).toBe("UNSAFE_CODE_GENERATION");
  });

  test("the fixture module answers its route on a plain boot", async () => {
    const target = elysiaTarget("fixture", fixturePath);
    const application = await target.boot(false);
    try {
      const response = await application.handle(new Request("http://localhost/fixture"));
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("fixture");
    } finally {
      await application.close();
    }
  });

  test("reports a plain-boot failure instead of a strict verdict", async () => {
    const results = await checkExamplesStrictCodegen([
      Object.freeze({
        name: "broken",
        platform: "elysia",
        boot: async (_strict: boolean) => {
          throw new Error("boom at boot");
        },
      }),
    ]);

    expect(results).toEqual([
      {
        name: "broken",
        platform: "elysia",
        passed: false,
        code: undefined,
        reason: "plain boot failed: boom at boot",
      },
    ]);
  });

  test("formats the table with a pass count", () => {
    const text = formatStrictCodegenResults([
      { name: "basic", platform: "elysia", passed: true, reason: "boots under strictCodegen" },
      {
        name: "hono",
        platform: "hono",
        passed: false,
        code: "UNSAFE_CODE_GENERATION",
        reason: "refused under strictCodegen: no generated invoker",
      },
    ]);

    expect(text).toContain("PASS basic");
    expect(text).toContain("FAIL hono");
    expect(text).toContain("strictCodegen: 1/2 examples pass");
  });
});

describe("check-examples-strict-codegen entry", () => {
  test("refuses arguments", async () => {
    expect(runCheckExamplesStrictCodegenEntry(["--bogus"])).rejects.toThrow(
      "Unknown arguments: --bogus.",
    );
  });
});
