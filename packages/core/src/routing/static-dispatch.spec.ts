import { describe, expect, test } from "bun:test";
import {
  httpErrors,
  type CanActivate,
  type MountedRoute,
  type PlatformRouteContext,
} from "@aponiajs/common";
import Type from "typebox";
import { createRouteExecutionRuntime } from "./route-handler.ts";
import { compileRouteMatcher, compileStaticDispatchTable } from "./static-dispatch.ts";

function makeMount(
  method: "GET" | "POST" | "HEAD",
  path: string,
  handler: () => unknown,
  guards: readonly CanActivate[] = [],
): MountedRoute {
  const instance = { handle: handler };
  return {
    route: {
      method,
      path,
      propertyKey: "handle",
      parameters: [],
      declaredParameterCount: 0,
      pipes: [],
      enhancers: { guards: [], interceptors: [], filters: [] },
      schema: undefined,
      serializer: undefined,
    },
    controller: class {} as never,
    instance,
    guards,
    interceptors: [],
    filters: [],
    pipes: [],
  };
}

describe("compileStaticDispatchTable", () => {
  test("returns undefined when disabled or when interfering features are present", () => {
    const routes = [makeMount("GET", "/ping", () => ({ ok: true }))];
    expect(compileStaticDispatchTable(routes, { enabled: false })).toBeUndefined();
    expect(compileStaticDispatchTable(routes, { hasNativePlugins: true })).toBeUndefined();
    expect(compileStaticDispatchTable(routes, { hasMiddleware: true })).toBeUndefined();
    expect(compileStaticDispatchTable(routes, { hasHttpPolicies: true })).toBeUndefined();
    expect(compileStaticDispatchTable(routes, { hasRequestHooks: true })).toBeUndefined();
    expect(compileStaticDispatchTable(routes, { hasVersioning: true })).toBeUndefined();
    expect(compileStaticDispatchTable(routes, { hasRequestContext: true })).toBeUndefined();
    expect(compileStaticDispatchTable(routes, { hasStaticAssets: true })).toBeUndefined();
    expect(compileStaticDispatchTable(routes, { globalPipesCount: 1 })).toBeUndefined();
  });

  test("dispatches static GET, HEAD, string, binary, null, and Response values and populates bunRoutes", async () => {
    const routes = [
      makeMount("GET", "/json", () => ({ ok: true })),
      makeMount("GET", "/text", () => "hello"),
      makeMount("GET", "/bytes", () => new Uint8Array([1, 2, 3])),
      makeMount("GET", "/empty", () => null),
      makeMount("GET", "/native", () => new Response("custom", { status: 201 })),
      makeMount("HEAD", "/head-json", () => ({ ok: true })),
      makeMount("GET", "/shared", () => "get-shared"),
      makeMount("POST", "/shared", () => "post-shared"),
      makeMount("GET", "/users/:id", () => "dynamic"),
    ];

    const table = compileStaticDispatchTable(routes, {});
    expect(table).toBeDefined();

    const jsonRes = await table!.dispatch(new Request("http://localhost/json?x=1"))!;
    expect(jsonRes.status).toBe(200);
    expect(await jsonRes.json()).toEqual({ ok: true });
    expect(
      table!.dispatch(new Request("http://localhost/json", { method: "PUT" })),
    ).toBeUndefined();

    const textRes = await table!.dispatch(new Request("http://localhost/text"))!;
    expect(await textRes.text()).toBe("hello");
    expect(textRes.headers.get("content-type")).toContain("text/plain");

    const bytesRes = await table!.dispatch(new Request("http://localhost/bytes"))!;
    expect(new Uint8Array(await bytesRes.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    const emptyRes = await table!.dispatch(new Request("http://localhost/empty"))!;
    expect(await emptyRes.text()).toBe("");

    const nativeRes = await table!.dispatch(new Request("http://localhost/native"))!;
    expect(nativeRes.status).toBe(201);
    expect(await nativeRes.text()).toBe("custom");

    const headRes = await table!.dispatch(
      new Request("http://localhost/head-json", { method: "HEAD" }),
    )!;
    expect(headRes.headers.get("content-type")).toContain("application/json");
    expect(await headRes.text()).toBe("");

    // Single-method GET routes are registered in bunRoutes; shared-path routes are excluded.
    expect(typeof table!.bunRoutes["/json"]).toBe("function");
    expect(table!.bunRoutes["/shared"]).toBeUndefined();
    expect(table!.bunRoutes["/users/:id"]).toBeUndefined();
    expect(table!.dispatch(new Request("http://localhost/users/1"))).toBeUndefined();
  });

  test("streams a bare ReadableStream return instead of JSON-encoding it to {}", async () => {
    const encoder = new TextEncoder();
    const stream = (): ReadableStream<Uint8Array> =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode("chunk-one"));
          controller.enqueue(encoder.encode("chunk-two"));
          controller.close();
        },
      });
    const routes = [
      makeMount("GET", "/stream", () => stream()),
      makeMount("GET", "/async-stream", async () => stream()),
      makeMount("HEAD", "/stream-head", () => stream()),
    ];

    const table = compileStaticDispatchTable(routes, {});
    expect(table).toBeDefined();

    const streamed = await table!.dispatch(new Request("http://localhost/stream"))!;
    expect(await streamed.text()).toBe("chunk-onechunk-two");

    const asyncStreamed = await table!.dispatch(new Request("http://localhost/async-stream"))!;
    expect(await asyncStreamed.text()).toBe("chunk-onechunk-two");

    // A HEAD answer carries no body, even when the handler returns a stream.
    const head = await table!.dispatch(
      new Request("http://localhost/stream-head", { method: "HEAD" }),
    )!;
    expect(await head.text()).toBe("");
  });

  test("executes single and multi zero-arg guards (sync & async) and maps errors", async () => {
    const syncAllow: CanActivate = { canActivate: () => true };
    const syncDeny: CanActivate = { canActivate: () => false };
    const asyncAllow: CanActivate = { canActivate: async () => true };
    const asyncDeny: CanActivate = { canActivate: async () => false };
    const throwingGuard: CanActivate = {
      canActivate: () => {
        throw new Error("guard boom");
      },
    };
    const asyncThrowGuard: CanActivate = {
      canActivate: async () => {
        throw new Error("async guard boom");
      },
    };
    const argGuard: CanActivate = {
      canActivate: (_ctx) => true,
    };

    const routes = [
      makeMount("GET", "/g1-ok", () => "ok", [syncAllow]),
      makeMount("GET", "/g1-no", () => "no", [syncDeny]),
      makeMount("GET", "/g1-async-ok", () => "ok", [asyncAllow]),
      makeMount("GET", "/g1-async-no", () => "no", [asyncDeny]),
      makeMount("GET", "/g1-async-throw", () => "no", [asyncThrowGuard]),
      makeMount("GET", "/g2-ok", () => "ok", [syncAllow, asyncAllow]),
      makeMount("GET", "/g2-no", () => "no", [syncAllow, asyncDeny]),
      makeMount("GET", "/g2-async-throw", () => "no", [syncAllow, asyncThrowGuard]),
      makeMount("GET", "/g-throw", () => "no", [throwingGuard]),
      makeMount("GET", "/g2-throw", () => "no", [syncAllow, throwingGuard]),
      makeMount("GET", "/g-arg", () => "no", [argGuard]),
      makeMount("GET", "/with-arg", ((_x: unknown) => "no") as () => unknown),
      makeMount("GET", "/err-http", () => {
        throw httpErrors.badRequest("bad");
      }),
      makeMount("GET", "/err-to-resp", () => {
        throw { toResponse: () => new Response("custom-err", { status: 418 }) };
      }),
      makeMount("GET", "/err-on-err", () => {
        throw new Error("custom-handled");
      }),
      makeMount("GET", "/err-500", () => {
        throw new Error("unhandled");
      }),
      makeMount("GET", "/async-throw", async () => {
        throw new Error("async-unhandled");
      }),
    ];

    const table = compileStaticDispatchTable(routes, {
      logger: {
        log: () => {},
        warn: () => {},
        fatal: () => {},
        error: () => {
          throw new Error("logger failed");
        },
        debug: () => {},
        verbose: () => {},
      },
      onError: (err) =>
        err instanceof Error && err.message === "custom-handled"
          ? new Response("handled", { status: 422 })
          : undefined,
    })!;

    expect(await (await table.dispatch(new Request("http://localhost/g1-ok"))!).text()).toBe("ok");
    expect((await table.dispatch(new Request("http://localhost/g1-no"))!).status).toBe(403);
    expect(await (await table.dispatch(new Request("http://localhost/g1-async-ok"))!).text()).toBe(
      "ok",
    );
    expect((await table.dispatch(new Request("http://localhost/g1-async-no"))!).status).toBe(403);
    expect((await table.dispatch(new Request("http://localhost/g1-async-throw"))!).status).toBe(
      500,
    );
    expect(await (await table.dispatch(new Request("http://localhost/g2-ok"))!).text()).toBe("ok");
    expect((await table.dispatch(new Request("http://localhost/g2-no"))!).status).toBe(403);
    expect((await table.dispatch(new Request("http://localhost/g2-async-throw"))!).status).toBe(
      500,
    );
    expect((await table.dispatch(new Request("http://localhost/g-throw"))!).status).toBe(500);
    expect((await table.dispatch(new Request("http://localhost/g2-throw"))!).status).toBe(500);
    expect(table.dispatch(new Request("http://localhost/g-arg"))).toBeUndefined();
    expect(table.dispatch(new Request("http://localhost/with-arg"))).toBeUndefined();
    expect((await table.dispatch(new Request("http://localhost/err-http"))!).status).toBe(400);
    expect((await table.dispatch(new Request("http://localhost/err-to-resp"))!).status).toBe(418);
    expect((await table.dispatch(new Request("http://localhost/err-on-err"))!).status).toBe(422);
    expect((await table.dispatch(new Request("http://localhost/err-500"))!).status).toBe(500);
    expect((await table.dispatch(new Request("http://localhost/async-throw"))!).status).toBe(500);
  });

  test("refuses a guard that returns undefined, null, or 0 on the single and multi paths", async () => {
    const falsy = (value: unknown): CanActivate => ({
      canActivate: () => value as boolean,
    });
    const falsyAsync = (value: unknown): CanActivate => ({
      canActivate: async () => value as boolean,
    });
    const allow: CanActivate = { canActivate: () => true };

    const routes = [
      makeMount("GET", "/s-undefined", () => "no", [falsy(undefined)]),
      makeMount("GET", "/s-null", () => "no", [falsy(null)]),
      makeMount("GET", "/s-zero", () => "no", [falsy(0)]),
      makeMount("GET", "/s-async-undefined", () => "no", [falsyAsync(undefined)]),
      makeMount("GET", "/s-async-zero", () => "no", [falsyAsync(0)]),
      makeMount("GET", "/m-second-undefined", () => "no", [allow, falsy(undefined)]),
      makeMount("GET", "/m-second-null", () => "no", [allow, falsy(null)]),
      makeMount("GET", "/m-async-second-zero", () => "no", [allow, falsyAsync(0)]),
      makeMount("GET", "/m-ok", () => "ok", [allow, allow]),
    ];

    const table = compileStaticDispatchTable(routes, {})!;

    for (const path of [
      "/s-undefined",
      "/s-null",
      "/s-zero",
      "/s-async-undefined",
      "/s-async-zero",
      "/m-second-undefined",
      "/m-second-null",
      "/m-async-second-zero",
    ]) {
      expect((await table.dispatch(new Request(`http://localhost${path}`))!).status).toBe(403);
    }
    expect(await (await table.dispatch(new Request("http://localhost/m-ok"))!).text()).toBe("ok");
  });
});

describe("compileRouteMatcher", () => {
  test("matches literals, params, optional params, wildcards, and the root", () => {
    expect(compileRouteMatcher("/users/:id").match("/users/42")).toEqual({ id: "42" });
    expect(compileRouteMatcher("/users/:id").match("/users")).toBeUndefined();
    expect(compileRouteMatcher("/users/:id").match("/users/42/posts")).toBeUndefined();
    expect(compileRouteMatcher("/users/:id").match("/users/42/")).toEqual({ id: "42" });

    expect(compileRouteMatcher("/users/:id?").match("/users")).toEqual({});
    expect(compileRouteMatcher("/users/:id?").match("/users/42")).toEqual({ id: "42" });
    expect(compileRouteMatcher("/users/:id?").match("/users/42/posts")).toBeUndefined();

    expect(compileRouteMatcher("/assets/*").match("/assets/a/b")).toEqual({ "*": "a/b" });
    expect(compileRouteMatcher("/assets/*").match("/assets")).toEqual({ "*": "" });
    expect(compileRouteMatcher("/assets/*").match("/other")).toBeUndefined();

    expect(compileRouteMatcher("/about").match("/about")).toEqual({});
    expect(compileRouteMatcher("/about").match("/about/us")).toBeUndefined();

    expect(compileRouteMatcher("/").match("/")).toEqual({});
    expect(compileRouteMatcher("/").match("/users")).toBeUndefined();
  });

  test("percent-decodes captured segments and keeps malformed escapes raw", () => {
    expect(compileRouteMatcher("/users/:id").match("/users/a%20b")).toEqual({ id: "a b" });
    expect(compileRouteMatcher("/users/:id").match("/users/100%zz")).toEqual({ id: "100%zz" });
  });

  test("names the captured parameters in pattern order", () => {
    expect(compileRouteMatcher("/users/:userId/posts/:postId").paramNames).toEqual([
      "userId",
      "postId",
    ]);
    expect(compileRouteMatcher("/assets/*").paramNames).toEqual(["*"]);
    expect(compileRouteMatcher("/about").paramNames).toEqual([]);
  });
});

describe("compileStaticDispatchTable single-pass tier", () => {
  const runtime = createRouteExecutionRuntime({ routes: [] });

  function makeParamMount(
    method: "GET" | "POST",
    path: string,
    handler: (context: PlatformRouteContext) => unknown,
    extra: Partial<MountedRoute> & {
      readonly schema?: MountedRoute["route"]["schema"];
    } = {},
  ): MountedRoute {
    const instance = { handle: handler };
    return {
      route: {
        method,
        path,
        propertyKey: "handle",
        parameters: [],
        declaredParameterCount: 1,
        pipes: [],
        enhancers: { guards: [], interceptors: [], filters: [] },
        schema: extra.schema,
        serializer: undefined,
      },
      controller: class {} as never,
      instance,
      guards: extra.guards ?? [],
      interceptors: extra.interceptors ?? [],
      filters: extra.filters ?? [],
      pipes: [],
      ...(extra.resolveInstance === undefined ? {} : { resolveInstance: extra.resolveInstance }),
    };
  }

  test("dispatches a param route with the captured parameters", async () => {
    const seen: Record<string, string>[] = [];
    const table = compileStaticDispatchTable(
      [
        makeParamMount("GET", "/users/:id", (context) => {
          seen.push({ ...context.params });
          return { id: context.params.id };
        }),
      ],
      { singlePass: { runtime } },
    );
    expect(table).toBeDefined();
    const response = await table!.dispatch(new Request("http://localhost/users/42"))!;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "42" });
    expect(seen).toEqual([{ id: "42" }]);
    expect(table!.dispatch(new Request("http://localhost/users"))).toBeUndefined();
    expect(
      table!.dispatch(new Request("http://localhost/users/42", { method: "POST" })),
    ).toBeUndefined();
    expect(table!.bunRoutes["/users/:id"]).toBeUndefined();
  });

  test("a table with only param routes is still built", async () => {
    const table = compileStaticDispatchTable([makeParamMount("GET", "/users/:id", () => "one")], {
      singlePass: { runtime },
    });
    expect(table).toBeDefined();
    expect(await (await table!.dispatch(new Request("http://localhost/users/9"))!).text()).toBe(
      "one",
    );
  });

  test("without the singlePass option a param route falls through to the host", () => {
    const table = compileStaticDispatchTable(
      [makeParamMount("GET", "/users/:id", () => "one")],
      {},
    );
    expect(table).toBeUndefined();
  });

  test("validates a query schema on a dispatched route and refuses invalid input with 422", async () => {
    const table = compileStaticDispatchTable(
      [
        makeParamMount("GET", "/search", (context) => ({ n: context.query.n }), {
          schema: { query: Type.Object({ n: Type.Number() }) },
        }),
      ],
      { singlePass: { runtime } },
    );
    const ok = await table!.dispatch(new Request("http://localhost/search?n=42"))!;
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ n: 42 });
    const bad = await table!.dispatch(new Request("http://localhost/search?n=nope"))!;
    expect(bad.status).toBe(422);
  });

  test("a literal route wins over a param route for the same pathname", async () => {
    const table = compileStaticDispatchTable(
      [
        makeParamMount("GET", "/users/:id", () => "param"),
        makeParamMount("GET", "/users/new", () => "literal"),
      ],
      { singlePass: { runtime } },
    );
    expect(await (await table!.dispatch(new Request("http://localhost/users/new"))!).text()).toBe(
      "literal",
    );
    expect(await (await table!.dispatch(new Request("http://localhost/users/7"))!).text()).toBe(
      "param",
    );
  });

  test("a denied POST with an invalid body answers 403 through the table, before decode", async () => {
    const table = compileStaticDispatchTable(
      [
        makeParamMount("POST", "/items/:id", () => ({ ok: true }), {
          guards: [{ canActivate: () => false }],
          schema: { body: Type.Object({ name: Type.String() }) },
        }),
      ],
      { singlePass: { runtime } },
    );
    const response = await table!.dispatch(
      new Request("http://localhost/items/7", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: 42 }),
      }),
    )!;
    expect(response.status).toBe(403);
  });

  test("a trailing slash still matches a param route", async () => {
    const table = compileStaticDispatchTable(
      [makeParamMount("GET", "/users/:id", (context) => context.params.id!)],
      { singlePass: { runtime } },
    );
    expect(await (await table!.dispatch(new Request("http://localhost/users/42/"))!).text()).toBe(
      "42",
    );
  });

  test("a trailing slash still matches an exact route", async () => {
    const table = compileStaticDispatchTable([makeMount("GET", "/ok", () => "ok")], {});
    expect(table).toBeDefined();
    expect(await (await table!.dispatch(new Request("http://localhost/ok/"))!).text()).toBe("ok");
  });

  test("a route whose handler is missing is skipped by the table", () => {
    const good = makeMount("GET", "/ok", () => "ok");
    const broken: MountedRoute = {
      ...good,
      route: { ...good.route, path: "/broken", propertyKey: "missing" },
    };
    const table = compileStaticDispatchTable([good, broken], {});
    expect(table).toBeDefined();
    expect(table!.dispatch(new Request("http://localhost/broken"))).toBeUndefined();
    expect(table!.dispatch(new Request("http://localhost/ok"))).toBeDefined();
  });

  test("a param-route handler reads the lazy query, headers, cookie, and host slots", async () => {
    const table = compileStaticDispatchTable(
      [
        makeParamMount("GET", "/users/:id", (context) => ({
          id: context.params.id,
          query: context.query,
          headers: context.headers,
          cookie: context.cookie,
          host: context.host,
        })),
      ],
      { singlePass: { runtime } },
    );
    const response = await table!.dispatch(
      new Request("http://localhost/users/42?n=7", {
        headers: { "x-trace": "t1", cookie: "session=abc" },
      }),
    )!;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: "42",
      query: { n: "7" },
      headers: expect.objectContaining({ "x-trace": "t1" }),
      cookie: { session: { value: "abc" } },
      host: "localhost",
    });
  });

  test("a param-route handler answers through the context status helper", async () => {
    const table = compileStaticDispatchTable(
      [
        makeParamMount("GET", "/users/:id", (context) =>
          context.status(201, { id: context.params.id }),
        ),
      ],
      { singlePass: { runtime } },
    );
    const response = await table!.dispatch(new Request("http://localhost/users/42"))!;
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: "42" });
  });

  test("a param route with passing schemas hands the handler coerced slot values", async () => {
    const table = compileStaticDispatchTable(
      [
        makeParamMount(
          "GET",
          "/users/:id",
          (context) => ({
            id: context.params.id,
            n: context.query.n,
            trace: context.headers["x-trace"],
            session: context.cookie.session,
          }),
          {
            schema: {
              params: Type.Object({ id: Type.Number() }),
              query: Type.Object({ n: Type.Number() }),
              headers: Type.Object({ "x-trace": Type.String() }),
              cookie: Type.Object({ session: Type.String() }),
            },
          },
        ),
      ],
      { singlePass: { runtime } },
    );
    const response = await table!.dispatch(
      new Request("http://localhost/users/42?n=7", {
        headers: { "x-trace": "t1", cookie: "session=abc" },
      }),
    )!;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: 42,
      n: 7,
      trace: "t1",
      session: { value: "abc" },
    });
  });

  test("request-scoped and ALL routes stay out of the table", () => {
    const scoped = makeParamMount("GET", "/scoped/:id", () => "scoped", {
      resolveInstance: () => ({ handle: () => "scoped" }),
    });
    const all = makeParamMount("GET", "/all/:id", () => "all");
    const allMount: MountedRoute = {
      ...all,
      route: { ...all.route, method: "ALL" },
    };
    const table = compileStaticDispatchTable([scoped, allMount], { singlePass: { runtime } });
    expect(table).toBeUndefined();
  });

  test("a static route and a param route share one table", async () => {
    const staticMount: MountedRoute = {
      route: {
        method: "GET",
        path: "/ping",
        propertyKey: "handle",
        parameters: [],
        declaredParameterCount: 0,
        pipes: [],
        enhancers: { guards: [], interceptors: [], filters: [] },
        schema: undefined,
        serializer: undefined,
      },
      controller: class {} as never,
      instance: { handle: () => ({ ok: true }) },
      guards: [],
      interceptors: [],
      filters: [],
      pipes: [],
    };
    const table = compileStaticDispatchTable(
      [staticMount, makeParamMount("GET", "/users/:id", (context) => context.params.id!)],
      { singlePass: { runtime } },
    );
    expect(await (await table!.dispatch(new Request("http://localhost/ping"))!).json()).toEqual({
      ok: true,
    });
    expect(await (await table!.dispatch(new Request("http://localhost/users/3"))!).text()).toBe(
      "3",
    );
  });
});
