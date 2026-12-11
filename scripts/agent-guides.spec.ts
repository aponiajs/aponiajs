import { readlink } from "node:fs/promises";
import { describe, expect, test } from "bun:test";

const guideDirectories = [
  "docs",
  "examples",
  "scripts",
  "packages/aponiajs",
  "packages/auth",
  "packages/cache",
  "packages/cli",
  "packages/cloudflare",
  "packages/common",
  "packages/compiler",
  "packages/compression",
  "packages/config",
  "packages/core",
  "packages/cors",
  "packages/cqrs",
  "packages/create-aponia",
  "packages/cron",
  "packages/database",
  "packages/devtools",
  "packages/events",
  "packages/graphql",
  "packages/http",
  "packages/mapped-types",
  "packages/mcp",
  "packages/microservices",
  "packages/serverless",
  "packages/nitro",
  "packages/openapi",
  "packages/platform-elysia",
  "packages/platform-h3",
  "packages/platform-hono",
  "packages/platform-deno",
  "packages/queue",
  "packages/rate-limit",
  "packages/security",
  "packages/schematics",
  "packages/serve-static",
  "packages/session",
  "packages/terminus",
  "packages/testing",
  "packages/view",
] as const;

const rootGuide = await Bun.file("AGENTS.md").text();

describe("agent guides", () => {
  test("every package and supporting directory carries one", async () => {
    for (const directory of guideDirectories) {
      expect(await Bun.file(`${directory}/AGENTS.md`).exists()).toBe(true);
    }
  });

  test("the repository guide indexes every one of them", () => {
    for (const directory of guideDirectories) {
      expect(rootGuide).toContain(`(./${directory}/AGENTS.md)`);
    }
  });

  test("loads the repository rules on every agent turn", async () => {
    expect(await Bun.file("RULES.md").exists()).toBe(true);
    expect(rootGuide).toContain("At the start of every agent turn");
    expect(rootGuide).toContain("Read [`RULES.md`](./RULES.md) completely");
    expect(rootGuide).toContain("Do not rely on memory from a previous turn");
  });

  test("each guide points back at the repository guide", async () => {
    for (const directory of guideDirectories) {
      const guide = await Bun.file(`${directory}/AGENTS.md`).text();
      const parent = directory.includes("/") ? "../../AGENTS.md" : "../AGENTS.md";

      expect(guide).toContain(parent);
    }
  });

  test("CLAUDE.md and GEMINI.md stay symlinks to the real file", async () => {
    for (const directory of ["." as const, ...guideDirectories]) {
      for (const alias of ["CLAUDE.md", "GEMINI.md"]) {
        expect(await readlink(`${directory}/${alias}`)).toBe("AGENTS.md");
      }
    }
  });
});
