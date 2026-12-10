import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { Controller, Get, Module } from "@aponiajs/common";
import { AponiaFactory } from "../packages/platform-elysia/src/index.ts";
import {
  checkExamplesStrictCodegen,
  denoTarget,
  devtoolsTarget,
  elysiaTarget,
  EXAMPLE_STRICT_CODEGEN_TARGETS,
  exampleHasHttpRoutes,
  formatStrictCodegenResults,
  h3Target,
  honoTarget,
  nodeTarget,
  prepareStrictBoot,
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

  test("passes the examples with no HTTP route vacuously, without generating invokers", async () => {
    const results = await checkExamplesStrictCodegen([
      elysiaTarget("descriptors", "../examples/descriptors/src/app.module.ts"),
      elysiaTarget("microservices", "../examples/microservices/src/app.module.ts"),
      elysiaTarget("websockets", "../examples/websockets/src/app.module.ts"),
    ]);

    expect(results).toEqual([
      {
        name: "descriptors",
        platform: "elysia",
        passed: true,
        reason: "boots under strictCodegen",
      },
      {
        name: "microservices",
        platform: "elysia",
        passed: true,
        reason: "boots under strictCodegen",
      },
      {
        name: "websockets",
        platform: "elysia",
        passed: true,
        reason: "boots under strictCodegen",
      },
    ]);
  });

  test("the HTTP-route scan finds routes in a routed example and none in a routeless one", async () => {
    expect(await exampleHasHttpRoutes("basic")).toBe(true);
    expect(await exampleHasHttpRoutes("descriptors")).toBe(false);
    expect(await exampleHasHttpRoutes("microservices")).toBe(false);
    expect(await exampleHasHttpRoutes("websockets")).toBe(false);
  });

  test("passes the mcp example with the decorated fallback for its framework-owned endpoint", async () => {
    const results = await checkExamplesStrictCodegen([
      elysiaTarget("mcp", "../examples/mcp/src/app.module.ts", { allowDecoratedFallback: true }),
    ]);

    expect(results).toEqual([
      {
        name: "mcp",
        platform: "elysia",
        passed: true,
        reason: "boots under strictCodegen",
      },
    ]);
  });

  test("still refuses the mcp example without the fallback: its endpoint has no generated invoker", async () => {
    const results = await checkExamplesStrictCodegen([
      elysiaTarget("mcp", "../examples/mcp/src/app.module.ts"),
    ]);

    expect(results).toHaveLength(1);
    expect(results[0]?.passed).toBe(false);
    expect(results[0]?.code).toBe("UNSAFE_CODE_GENERATION");
    expect(results[0]?.reason).toContain("ALL /mcp");
  });

  test("answers the mcp example's HTTP routes through its generated invokers", async () => {
    const target = elysiaTarget("mcp", "../examples/mcp/src/app.module.ts", {
      allowDecoratedFallback: true,
    });
    const application = await target.boot(true);
    try {
      const list = await application.handle(new Request("http://localhost/cats/"));
      expect(list.status).toBe(200);
      expect(await list.json()).toEqual(["tom", "felix"]);

      const one = await application.handle(new Request("http://localhost/cats/whiskers"));
      expect(one.status).toBe(200);
      expect(await one.text()).toBe("cat-whiskers");

      const created = await application.handle(
        new Request("http://localhost/cats/", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "tom" }),
        }),
      );
      expect(created.status).toBe(200);
      expect(await created.json()).toEqual({ id: "new", name: "tom" });

      const admin = await application.handle(new Request("http://localhost/admin/"));
      expect(admin.status).toBe(200);
      expect(await admin.text()).toBe("ok");
    } finally {
      await application.close();
    }
  });

  test("answers the mcp example's HTTP routes on a plain boot of the original sources", async () => {
    // The strict boot above runs the handlers from the temporary copy, so it
    // cannot cover the original controller file; the plain boot runs them
    // where they were written.
    const target = elysiaTarget("mcp", "../examples/mcp/src/app.module.ts", {
      allowDecoratedFallback: true,
    });
    const application = await target.boot(false);
    try {
      const list = await application.handle(new Request("http://localhost/cats/"));
      expect(list.status).toBe(200);
      expect(await list.json()).toEqual(["tom", "felix"]);

      const one = await application.handle(new Request("http://localhost/cats/whiskers"));
      expect(await one.text()).toBe("cat-whiskers");

      const created = await application.handle(
        new Request("http://localhost/cats/", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "tom" }),
        }),
      );
      expect(await created.json()).toEqual({ id: "new", name: "tom" });

      const admin = await application.handle(new Request("http://localhost/admin/"));
      expect(await admin.text()).toBe("ok");
    } finally {
      await application.close();
    }
  });

  test("answers the mcp example's tools over its MCP endpoint", async () => {
    // The same JSON-RPC shape the @aponiajs/mcp suite speaks: one POST per
    // call, the reply read off the SSE `data:` lines. The calls run the
    // guard, the tool methods, and the injected service in the original
    // sources, which the strict boot's temporary copy cannot cover.
    const endpoint = "http://localhost/mcp";
    const token = Bun.env.MCP_TOKEN ?? "aponia-example-token";
    const jsonRpc = (body: unknown, init: RequestInit = {}): Request => {
      const headers = new globalThis.Headers(init.headers);
      headers.set("content-type", "application/json");
      headers.set("accept", "application/json, text/event-stream");
      const { headers: ignored, ...rest } = init;
      void ignored;
      return new Request(endpoint, {
        method: "POST",
        body: JSON.stringify(body),
        ...rest,
        headers,
      });
    };
    const payloadOf = async (response: Response): Promise<Record<string, unknown>> => {
      const text = await response.text();
      if (response.headers.get("content-type")?.includes("text/event-stream")) {
        const data = text
          .split("\n")
          .filter((line) => line.startsWith("data: "))
          .map((line) => line.slice(6))
          .join("\n");
        return JSON.parse(data) as Record<string, unknown>;
      }
      return JSON.parse(text) as Record<string, unknown>;
    };
    const toolText = (payload: Record<string, unknown>): string => {
      const result = payload.result as { content: readonly { text: string }[] };
      return result.content[0]?.text ?? "";
    };

    const target = elysiaTarget("mcp", "../examples/mcp/src/app.module.ts", {
      allowDecoratedFallback: true,
    });
    const application = await target.boot(false);
    try {
      await application.handle(
        jsonRpc({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "test", version: "1.0.0" },
          },
        }),
      );

      const auth = { headers: { authorization: `Bearer ${token}` } };
      const added = await payloadOf(
        await application.handle(
          jsonRpc(
            {
              jsonrpc: "2.0",
              id: 2,
              method: "tools/call",
              params: { name: "add", arguments: { a: 2, b: 3 } },
            },
            auth,
          ),
        ),
      );
      expect(toolText(added)).toBe("5");

      const described = await payloadOf(
        await application.handle(
          jsonRpc(
            {
              jsonrpc: "2.0",
              id: 3,
              method: "tools/call",
              params: { name: "describeApplication", arguments: {} },
            },
            auth,
          ),
        ),
      );
      expect(toolText(described)).toBe(
        "An AponiaJS application serving a Model Context Protocol endpoint.",
      );
    } finally {
      await application.close();
    }
  });

  test("answers the descriptors example's descriptor-defined routes", async () => {
    const target = elysiaTarget("descriptors", "../examples/descriptors/src/app.module.ts");
    const application = await target.boot(true);
    try {
      const first = await application.handle(new Request("http://localhost/metrics"));
      expect(first.status).toBe(200);
      expect(await first.json()).toEqual({ namespace: "descriptors", hits: 1 });

      const second = await application.handle(new Request("http://localhost/metrics"));
      expect(await second.json()).toEqual({ namespace: "descriptors", hits: 2 });

      const missing = await application.handle(new Request("http://localhost/metrics/missing"));
      expect(missing.status).toBe(404);
    } finally {
      await application.close();
    }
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

describe("prepareStrictBoot", () => {
  // A module whose providers collection is not an array literal declines its
  // descriptors while its controller still generates an invoker, so
  // generateInvokers returns a decline instead of throwing: the one shape
  // that reaches the decline report. The fixture lives only for this test —
  // the target list must name every example directory exactly once.
  const fixtureDir = join(import.meta.dir, "..", "examples", "__decline-fixture__");

  async function writeDeclineFixture(): Promise<void> {
    await rm(fixtureDir, { recursive: true, force: true });
    await mkdir(join(fixtureDir, "src"), { recursive: true });
    // prepareStrictBoot creates its copy under the example's node_modules.
    await mkdir(join(fixtureDir, "node_modules"), { recursive: true });
    await Bun.write(
      join(fixtureDir, "src", "cats.controller.ts"),
      `import { Controller, Get } from "@aponiajs/common";

@Controller("cats")
export class CatsController {
  @Get()
  findAll(): readonly string[] {
    return ["tom"];
  }
}
`,
    );
    await Bun.write(
      join(fixtureDir, "src", "app.module.ts"),
      `import { Module } from "@aponiajs/common";
import { CatsController } from "./cats.controller.ts";

const providers: never[] = [];

@Module({ controllers: [CatsController], providers })
export class AppModule {}
`,
    );
  }

  test("reports a generation decline instead of booting", async () => {
    await writeDeclineFixture();
    try {
      await expect(
        prepareStrictBoot(
          "__decline-fixture__",
          "../examples/__decline-fixture__/src/app.module.ts",
          async () => {
            throw new Error("loadFromCopy must not run after a decline");
          },
        ),
      ).rejects.toThrow("generateInvokers declined");
    } finally {
      await rm(fixtureDir, { recursive: true, force: true });
    }
  });

  test("cleans up its copy and rethrows when the copy cannot be loaded", async () => {
    await expect(
      prepareStrictBoot("basic", "../examples/basic/src/app.module.ts", async () => {
        throw new Error("boom at load");
      }),
    ).rejects.toThrow("boom at load");
  });
});

describe("check-examples-strict-codegen entry", () => {
  test("refuses arguments", async () => {
    expect(runCheckExamplesStrictCodegenEntry(["--bogus"])).rejects.toThrow(
      "Unknown arguments: --bogus.",
    );
  });
});
