import { describe, expect, test } from "bun:test";
import {
  compileMiddlewareConfigs,
  matchesMiddlewarePath,
  normalizeMiddlewarePath,
  runCompiledMiddlewareChain,
} from "./route-matching.ts";

const patterns: readonly string[] = [
  "/",
  "",
  "/api",
  "api",
  "/api/",
  "/api/*",
  "/*",
  "*",
  "/api/users/:id",
  "/users/:id/*",
  "/users/:id/posts",
  "/a/*/b",
  "/files/:name.txt",
  "/x/:id/:sub",
  "/admin/:section/:page",
  "/a.b/c+d",
  "/users/:id.json",
  "/:a/:b",
  "/trailing/",
  "/api/users/:id/items/:itemId",
];

const paths: readonly string[] = [
  "/",
  "/api",
  "/api/",
  "/api/users",
  "/api/users/42",
  "/api/users/42/",
  "/api/users/42/posts",
  "/api/users/42/posts/7",
  "/apiary",
  "/users/42",
  "/users/:id",
  "/users/:id/posts",
  "/users/42/posts",
  "/a/x/b",
  "/a/x/y/b",
  "/a/*/b",
  "/a/*/b/c",
  "/files/report.txt",
  "/files/:name.txt",
  "/x/1/2",
  "/x/1",
  "/admin/settings/general",
  "/a.b/c+d",
  "/a.b/cd",
  "/users/1.json",
  "/:a/:b",
  "//foo",
  "/trailing",
  "/trailing/",
  "api/users/42",
  "/other/path",
];

describe("compiled middleware matchers", () => {
  test("a compiled pattern matches exactly what matchesMiddlewarePath matches", () => {
    for (const pattern of patterns) {
      const compiled = compileMiddlewareConfigs([
        { middleware: [], targets: [pattern], excluded: [] },
      ]);
      const matchPath = compiled[0]!.targets[0]!.matchPath;
      for (const path of paths) {
        expect(
          matchPath(normalizeMiddlewarePath(path)),
          `pattern ${JSON.stringify(pattern)} path ${JSON.stringify(path)}`,
        ).toBe(matchesMiddlewarePath(pattern, path));
      }
    }
  });

  test("the chain normalizes the request path once and matches unnormalized input", async () => {
    const calls: string[] = [];
    const compiled = compileMiddlewareConfigs([
      {
        middleware: [
          {
            use: async (_ctx: unknown, next: () => Promise<unknown>) => {
              calls.push("mw");
              return await next();
            },
          },
        ],
        targets: ["/api/users/:id", "/assets/*"],
        excluded: ["/api/users/skip"],
      },
    ]);
    const next = async () => "ok";

    expect(await runCompiledMiddlewareChain(compiled, {}, "/api/users/42/", "GET", next)).toBe(
      "ok",
    );
    expect(await runCompiledMiddlewareChain(compiled, {}, "api/users/42", "GET", next)).toBe("ok");
    expect(await runCompiledMiddlewareChain(compiled, {}, "/assets/a/b", "GET", next)).toBe("ok");
    expect(await runCompiledMiddlewareChain(compiled, {}, "/api/users/skip", "GET", next)).toBe(
      "ok",
    );
    expect(await runCompiledMiddlewareChain(compiled, {}, "/other", "GET", next)).toBe("ok");
    expect(calls).toEqual(["mw", "mw", "mw"]);
  });

  test("a literal pattern with regex characters matches only itself", async () => {
    const compiled = compileMiddlewareConfigs([
      {
        middleware: [{ use: async (_ctx: unknown, next: () => Promise<unknown>) => await next() }],
        targets: ["/a.b/c+d"],
        excluded: [],
      },
    ]);
    const calls: string[] = [];
    const counting = compileMiddlewareConfigs([
      {
        middleware: [
          {
            use: async (_ctx: unknown, next: () => Promise<unknown>) => {
              calls.push("mw");
              return await next();
            },
          },
        ],
        targets: ["/a.b/c+d"],
        excluded: [],
      },
    ]);
    const next = async () => "ok";
    expect(await runCompiledMiddlewareChain(counting, {}, "/a.b/c+d", "GET", next)).toBe("ok");
    expect(await runCompiledMiddlewareChain(counting, {}, "/axb/cdd", "GET", next)).toBe("ok");
    expect(await runCompiledMiddlewareChain(counting, {}, "/a.b/c+d/e", "GET", next)).toBe("ok");
    expect(calls).toEqual(["mw", "mw"]);
    expect(compiled[0]!.targets[0]!.matchPath("/a.b/c+d")).toBe(true);
  });
});
