import { describe, expect, test } from "bun:test";
import { compileRouteMatcher } from "./route-matcher.ts";

describe("route matcher", () => {
  test("matches literals and captures one segment per parameter", () => {
    const match = compileRouteMatcher("/users/:id/posts/:postId");
    expect(match("/users/42/posts/7")).toEqual({ id: "42", postId: "7" });
    expect(match("/users/42/posts")).toBeUndefined();
    expect(match("/users/42/comments/7")).toBeUndefined();
    expect(match("/users")).toBeUndefined();
  });

  test("percent-decodes a parameter and keeps a malformed escape raw", () => {
    const match = compileRouteMatcher("/files/:name");
    expect(match("/files/hello%20world")).toEqual({ name: "hello world" });
    expect(match("/files/%zz")).toEqual({ name: "%zz" });
  });

  test("captures the rest of the path under a trailing wildcard", () => {
    const match = compileRouteMatcher("/static/*");
    expect(match("/static/css/app.css")).toEqual({ "*": "css/app.css" });
    expect(match("/static/")).toEqual({ "*": "" });
    expect(match("/static")).toEqual({ "*": "" });
    expect(match("/other/css/app.css")).toBeUndefined();
  });

  test("declines a path shorter than the wildcard's fixed prefix", () => {
    const match = compileRouteMatcher("/files/*");
    expect(match("/")).toBeUndefined();
  });

  test("treats a wildcard that is not trailing as a literal segment", () => {
    const match = compileRouteMatcher("/a/*/b");
    expect(match("/a/*/b")).toEqual({});
    expect(match("/a/x/b")).toBeUndefined();
  });

  test("matches the root path", () => {
    const match = compileRouteMatcher("/");
    expect(match("/")).toEqual({});
    expect(match("/x")).toBeUndefined();
  });
});
