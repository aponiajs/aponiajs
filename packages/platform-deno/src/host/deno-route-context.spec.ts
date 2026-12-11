import { describe, expect, test } from "bun:test";
import { applySettings, LazyDenoRouteContext } from "./deno-route-context.ts";

function context(init: {
  readonly url?: string;
  readonly headers?: Record<string, string>;
  readonly ip?: string;
  readonly params?: Readonly<Record<string, string>>;
}): LazyDenoRouteContext {
  return new LazyDenoRouteContext({
    request: new Request(init.url ?? "http://localhost/plain?a=1&b=2&b=3", {
      headers: init.headers ?? { "x-one": "1", cookie: "session=abc; theme=dark" },
    }),
    path: "/plain",
    store: {},
    ip: init.ip,
    params: init.params,
  });
}

describe("LazyDenoRouteContext", () => {
  test("reads params lazily, defaulting to an empty record without a matcher", () => {
    const plain = context({});
    expect(plain.params).toEqual({});
    const withParams = context({ params: { name: "ada" } });
    expect(withParams.params).toEqual({ name: "ada" });
    withParams.params = { name: "grace" };
    expect(withParams.params).toEqual({ name: "grace" });
  });

  test("reads and replaces the query", () => {
    const plain = context({});
    expect(plain.query).toEqual({ a: "1", b: ["2", "3"] });
    plain.query = { a: "9" };
    expect(plain.query).toEqual({ a: "9" });
  });

  test("reads and replaces the headers", () => {
    const plain = context({});
    expect(plain.headers).toEqual({ "x-one": "1", cookie: "session=abc; theme=dark" });
    plain.headers = { "x-two": "2" };
    expect(plain.headers).toEqual({ "x-two": "2" });
  });

  test("reads and replaces the cookies", () => {
    const plain = context({});
    expect(plain.cookie).toEqual({ session: { value: "abc" }, theme: { value: "dark" } });
    plain.cookie = { session: { value: "xyz" } };
    expect(plain.cookie).toEqual({ session: { value: "xyz" } });
  });

  test("reads the host from the request URL", () => {
    expect(context({ url: "http://example.test/plain" }).host).toBe("example.test");
  });

  test("builds the server address from the peer address, or states none", () => {
    expect(context({ ip: "203.0.113.7" }).server?.requestIP?.()).toEqual({
      address: "203.0.113.7",
    });
    expect(context({}).server).toBeUndefined();
  });
});

describe("applySettings", () => {
  test("returns the response unchanged when nothing was set", () => {
    const response = new Response("ok");
    expect(applySettings(response, { headers: {} })).toBe(response);
  });

  test("skips undefined headers and applies array headers as repeated values", () => {
    const response = applySettings(new Response("ok"), {
      headers: { "x-skip": undefined, "x-one": "1", "x-multi": ["a", "b"] },
    });
    expect(response.headers.get("x-one")).toBe("1");
    expect(response.headers.has("x-skip")).toBe(false);
    expect(response.headers.get("x-multi")).toBe("a, b");
  });

  test("a declared status wins only over a plain 200", () => {
    const plain = applySettings(new Response("ok"), { status: 201, headers: {} });
    expect(plain.status).toBe(201);
    const refusal = applySettings(new Response("no", { status: 403 }), {
      status: 201,
      headers: {},
    });
    expect(refusal.status).toBe(403);
  });

  test("a 204 answer carries no body", async () => {
    const response = applySettings(new Response("ok"), { status: 204, headers: {} });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
  });
});
