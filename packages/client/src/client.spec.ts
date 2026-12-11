import { expect, test } from "bun:test";
import { frameworkVersion } from "@aponiajs/common";
import { AponiaFactory as ElysiaFactory } from "@aponiajs/platform-elysia";
import { AponiaFactory as HonoFactory } from "@aponiajs/platform-hono";
import { AponiaFactory as H3Factory } from "@aponiajs/platform-h3";
import { z } from "zod";
import { routeMapArtifact } from "../../../examples/eden-treaty/src/routes.generated.ts";
import { AppModule } from "../../../examples/eden-treaty/src/app.module.ts";
import { createClient } from "./index.ts";
import type { ClientFetch } from "./index.ts";
import { ClientRouteError, StaleRouteMapError } from "./index.ts";

/**
 * Answers a client's fetch through a booted application, without a port.
 * `handle` may answer synchronously, so the wrapper is async to satisfy the
 * fetch contract's `Promise<Response>`.
 */
function handleFetch(handle: (request: Request) => Response | Promise<Response>): ClientFetch {
  return async (url, init) => {
    const target = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    return handle(new Request(target, init));
  };
}

/**
 * The runtime half of the client contract: what the treaty sends, and what it
 * resolves. The type half — wrong method, path, or parameter as a compile-time
 * error — lives in `test/client.conformance.ts`, where the Vite+ lane reads
 * it; this lane proves the calls reach the server with the right shape.
 */

const UserSchema = z.object({ id: z.number(), name: z.string() });
const CreateUserSchema = z.object({ name: z.string().min(2) });
const SearchQuery = z.object({ q: z.string().optional(), page: z.number().optional() });

const testMap = {
  framework: frameworkVersion,
  routes: [
    {
      method: "GET",
      path: "/users",
      controller: "UsersController",
      handler: "findAll",
      query: SearchQuery,
      response: z.array(UserSchema),
    },
    {
      method: "GET",
      path: "/users/:id",
      controller: "UsersController",
      handler: "findById",
      params: z.object({ id: z.number() }),
      response: UserSchema,
    },
    {
      method: "POST",
      path: "/users",
      controller: "UsersController",
      handler: "create",
      body: CreateUserSchema,
      response: UserSchema,
    },
    {
      method: "GET",
      path: "/users/audit",
      controller: "UsersController",
      handler: "audit",
      response: z.array(z.object({ type: z.string() })),
    },
  ],
  declined: [],
} as const;

interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | undefined;
}

class StubFetch {
  readonly requests: RecordedRequest[] = [];
  readonly #responses = new Map<string, { status: number; body: unknown; contentType: string }>();

  respond(method: string, path: string, status: number, body: unknown): void {
    this.#responses.set(`${method} ${path}`, { status, body, contentType: "application/json" });
  }

  respondText(method: string, path: string, status: number, body: string): void {
    this.#responses.set(`${method} ${path}`, { status, body, contentType: "text/plain" });
  }

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? init.body : undefined;
    this.requests.push({
      url: url.toString(),
      method,
      headers: Object.fromEntries(headers.entries()),
      body,
    });
    const found = this.#responses.get(`${method} ${url.pathname}`);
    if (found === undefined) {
      return new Response(JSON.stringify({ message: "Not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }
    const payload = typeof found.body === "string" ? found.body : JSON.stringify(found.body);
    return new Response(payload, {
      status: found.status,
      headers: { "Content-Type": found.contentType },
    });
  };
}

test("sends a GET to the route path and resolves the parsed body as data", async () => {
  const stub = new StubFetch();
  stub.respond("GET", "/users", 200, [
    { id: 1, name: "Ada Lovelace" },
    { id: 2, name: "Grace Hopper" },
  ]);
  const client = createClient(testMap, "http://localhost:3000", { fetch: stub.fetch });

  const result = await client.users.get();

  expect(result.status).toBe(200);
  expect(result.data).toEqual([
    { id: 1, name: "Ada Lovelace" },
    { id: 2, name: "Grace Hopper" },
  ]);
  expect(result.error).toBeNull();
  expect(stub.requests).toHaveLength(1);
  expect(stub.requests[0]?.url).toBe("http://localhost:3000/users");
  expect(stub.requests[0]?.method).toBe("GET");
});

test("substitutes a path parameter into the path and encodes it", async () => {
  const stub = new StubFetch();
  stub.respond("GET", "/users/42", 200, { id: 42, name: "Ada Lovelace" });
  const client = createClient(testMap, "http://localhost:3000", { fetch: stub.fetch });

  const result = await client.users({ id: 42 }).get();

  expect(result.status).toBe(200);
  expect(result.data).toEqual({ id: 42, name: "Ada Lovelace" });
  expect(stub.requests[0]?.url).toBe("http://localhost:3000/users/42");
});

test("sends a POST with a JSON body and the JSON content type", async () => {
  const stub = new StubFetch();
  stub.respond("POST", "/users", 201, { id: 3, name: "Ada" });
  const client = createClient(testMap, "http://localhost:3000", { fetch: stub.fetch });

  const result = await client.users.post({ name: "Ada" });

  expect(result.status).toBe(201);
  expect(result.data).toEqual({ id: 3, name: "Ada" });
  expect(stub.requests[0]?.method).toBe("POST");
  expect(stub.requests[0]?.body).toBe(JSON.stringify({ name: "Ada" }));
  expect(stub.requests[0]?.headers["content-type"]).toBe("application/json");
});

test("serializes the query string and skips undefined values", async () => {
  const stub = new StubFetch();
  stub.respond("GET", "/users", 200, []);
  const client = createClient(testMap, "http://localhost:3000", { fetch: stub.fetch });

  await client.users.get({ query: { q: "ada", page: undefined } });

  expect(stub.requests[0]?.url).toBe("http://localhost:3000/users?q=ada");
});

test("sends per-call and client-level headers", async () => {
  const stub = new StubFetch();
  stub.respond("GET", "/users", 200, []);
  const client = createClient(testMap, "http://localhost:3000", {
    fetch: stub.fetch,
    headers: { "X-Client": "aponia" },
  });

  await client.users.get({ headers: { Authorization: "Bearer token" } });

  expect(stub.requests[0]?.headers["x-client"]).toBe("aponia");
  expect(stub.requests[0]?.headers["authorization"]).toBe("Bearer token");
});

test("resolves a non-2xx status with the parsed body as the error and no data", async () => {
  const stub = new StubFetch();
  stub.respond("GET", "/users/99", 404, { message: "User not found" });
  const client = createClient(testMap, "http://localhost:3000", { fetch: stub.fetch });

  const result = await client.users({ id: 99 }).get();

  expect(result.status).toBe(404);
  expect(result.data).toBeNull();
  expect(result.error).toEqual({ message: "User not found" });
});

test("resolves a non-JSON body as text", async () => {
  const stub = new StubFetch();
  stub.respondText("GET", "/users", 200, "ok");
  const client = createClient(testMap, "http://localhost:3000", { fetch: stub.fetch });

  const result = await client.users.get();

  expect(result.status).toBe(200);
  // Read as `unknown`: the schema types the data as the user array, and this
  // case proves the transport resolves a non-JSON body as text anyway.
  const data: unknown = result.data;
  expect(data).toBe("ok");
});

test("prefers the static segment over the parameter segment at the same position", async () => {
  const stub = new StubFetch();
  stub.respond("GET", "/users/audit", 200, [{ type: "login" }]);
  stub.respond("GET", "/users/7", 200, { id: 7, name: "Ada Lovelace" });
  const client = createClient(testMap, "http://localhost:3000", { fetch: stub.fetch });

  const audit = await client.users.audit.get();
  const user = await client.users({ id: 7 }).get();

  expect(audit.data).toEqual([{ type: "login" }]);
  expect(user.data).toEqual({ id: 7, name: "Ada Lovelace" });
  expect(stub.requests.map((request) => request.url)).toEqual([
    "http://localhost:3000/users/audit",
    "http://localhost:3000/users/7",
  ]);
});

test("refuses to call a node where no path parameter follows", () => {
  const client = createClient(testMap, "http://localhost:3000", {
    fetch: new StubFetch().fetch,
  });

  expect(() => (client.users.audit as unknown as (params: unknown) => unknown)({})).toThrow(
    /No path parameter follows \/users\/audit/,
  );
});

test("does not treat a treaty node as a thenable", () => {
  const client = createClient(testMap, "http://localhost:3000", {
    fetch: new StubFetch().fetch,
  });
  const node = client.users as unknown as { readonly then?: unknown };

  // Awaiting a node reads `then`; the proxy answers `undefined` so the node
  // is never mistaken for a promise.
  expect(node.then).toBeUndefined();
});

test("refuses to call a node whose static segment cannot follow a parameter segment", () => {
  const nestedMap = {
    framework: frameworkVersion,
    routes: [
      {
        method: "GET",
        path: "/users/:id/:action",
        controller: "UsersController",
        handler: "act",
      },
      {
        method: "GET",
        path: "/admin/:id/:action",
        controller: "AdminController",
        handler: "act",
      },
    ],
    declined: [],
  } as const;
  const client = createClient(nestedMap, "http://localhost:3000", {
    fetch: new StubFetch().fetch,
  });
  const users = client.users as unknown as { foo: (params: unknown) => unknown };

  // `/users/:id/:action` fails because `foo` is a static segment where the
  // route has a parameter; `/admin/:id/:action` fails because its first
  // segment is not `users`. Neither route lets the call through.
  expect(() => users.foo({})).toThrow(/No path parameter follows \/users\/foo/);
});

test("throws a named error when the parameter object names no value for the route", () => {
  const client = createClient(testMap, "http://localhost:3000", {
    fetch: new StubFetch().fetch,
  });
  const users = client.users as unknown as (params: Readonly<Record<string, string | number>>) => {
    get: () => Promise<unknown>;
  };

  expect(() => users({}).get()).toThrow(ClientRouteError);
});

test("throws a named error when the path names a segment no route declares", () => {
  const client = createClient(testMap, "http://localhost:3000", {
    fetch: new StubFetch().fetch,
  });
  const untyped = client as unknown as { admin: { get: () => Promise<unknown> } };

  expect(() => untyped.admin.get()).toThrow(ClientRouteError);
  try {
    void untyped.admin.get();
    expect.unreachable();
  } catch (error) {
    expect((error as ClientRouteError).details).toEqual({ method: "GET", path: "/admin" });
  }
});

test("serializes array and nested query values", async () => {
  const stub = new StubFetch();
  stub.respond("GET", "/users/2", 200, { id: 2, name: "Grace Hopper" });
  const client = createClient(testMap, "http://localhost:3000", { fetch: stub.fetch });

  await client.users({ id: 2 }).get({
    query: { tag: ["a", "b"], filter: { active: true } },
  });

  expect(stub.requests[0]?.url).toBe(
    "http://localhost:3000/users/2?tag=a&tag=b&filter=%7B%22active%22%3Atrue%7D",
  );
});

test("resolves an empty body as null data", async () => {
  const stub = new StubFetch();
  stub.respond("GET", "/users", 200, "");
  const client = createClient(testMap, "http://localhost:3000", { fetch: stub.fetch });

  const result = await client.users.get();

  expect(result.status).toBe(200);
  expect(result.data).toBeNull();
});

test("resolves a body that claims JSON but is not JSON as text", async () => {
  const stub = new StubFetch();
  stub.respond("GET", "/users", 200, "not json");
  const client = createClient(testMap, "http://localhost:3000", { fetch: stub.fetch });

  const result = await client.users.get();

  expect(result.status).toBe(200);
  const data: unknown = result.data;
  expect(data).toBe("not json");
});

test("throws a named error when the treaty calls a method the map does not have", () => {
  const client = createClient(testMap, "http://localhost:3000", {
    fetch: new StubFetch().fetch,
  });
  const untyped = client.users as unknown as { delete: () => Promise<unknown> };

  expect(() => untyped.delete()).toThrow(ClientRouteError);
  try {
    void untyped.delete();
    expect.unreachable();
  } catch (error) {
    const routeError = error as ClientRouteError;
    expect(routeError.code).toBe("UNKNOWN_CLIENT_ROUTE");
    expect(routeError.details).toEqual({ method: "DELETE", path: "/users" });
  }
});

test("prepends the application prefix to every request path", async () => {
  const stub = new StubFetch();
  stub.respond("GET", "/api/users", 200, []);
  const client = createClient(testMap, "http://localhost:3000", {
    fetch: stub.fetch,
    prefix: "/api",
  });

  await client.users.get();

  expect(stub.requests[0]?.url).toBe("http://localhost:3000/api/users");
});

test("strips trailing slashes from the base URL", async () => {
  const stub = new StubFetch();
  stub.respond("GET", "/users", 200, []);
  const client = createClient(testMap, "http://localhost:3000///", { fetch: stub.fetch });

  await client.users.get();

  expect(stub.requests[0]?.url).toBe("http://localhost:3000/users");
});

test("a base URL with a long slash run still builds the request in linear time", async () => {
  const stub = new StubFetch();
  const slashes = "/".repeat(50000);
  const baseUrl = `http://localhost:3000${slashes}x`;
  const client = createClient(testMap, baseUrl, { fetch: stub.fetch });

  // The old trailing-slash expression backtracked quadratically on a slash
  // run followed by other characters (about a second at 20,000 slashes, and
  // far past the test timeout at 50,000); the strip is a linear scan now,
  // so this stays far under a second.
  const started = performance.now();
  await client.users.get();
  const elapsed = performance.now() - started;

  expect(elapsed).toBeLessThan(1000);
  expect(stub.requests).toHaveLength(1);
  expect(stub.requests[0]?.url).toBe(`${baseUrl}/users`);
});

test("refuses a map from another release before returning a client", () => {
  const stale = { ...testMap, framework: "0.0.0" };
  expect(() =>
    createClient(stale, "http://localhost:3000", { fetch: new StubFetch().fetch }),
  ).toThrow(StaleRouteMapError);
});

test("refuses a map whose routes do not match the booted application", async () => {
  const application = await ElysiaFactory.create(AppModule, { logger: false });
  try {
    const stale = {
      ...routeMapArtifact,
      routes: routeMapArtifact.routes.filter((route) => route.method !== "POST"),
    };
    expect(() =>
      createClient(stale, "http://localhost", {
        application,
        fetch: handleFetch((request) => application.handle(request)),
      }),
    ).toThrow(StaleRouteMapError);
  } finally {
    await application.close();
  }
});

test("answers identically on Elysia, Hono, and H3 through the generated route map", async () => {
  const factories = [
    ["elysia", ElysiaFactory],
    ["hono", HonoFactory],
    ["h3", H3Factory],
  ] as const;
  const answers: Record<string, { list: unknown; one: unknown; created: unknown }> = {};

  for (const [name, factory] of factories) {
    const application = await factory.create(AppModule, { logger: false });
    try {
      const client = createClient(routeMapArtifact, "http://localhost", {
        application,
        fetch: handleFetch((request) => application.handle(request)),
      });
      const list = await client.users.get();
      const one = await client.users({ id: 1 }).get();
      const created = await client.users.post({ name: "Ada" });
      expect(list.status).toBe(200);
      expect(one.status).toBe(200);
      expect(created.status).toBe(200);
      answers[name] = { list: list.data, one: one.data, created: created.data };
    } finally {
      await application.close();
    }
  }

  expect(answers["hono"]).toEqual(answers["elysia"]);
  expect(answers["h3"]).toEqual(answers["elysia"]);
  expect(answers["elysia"]?.list).toEqual([
    { id: 1, name: "Ada Lovelace" },
    { id: 2, name: "Grace Hopper" },
  ]);
  expect(answers["elysia"]?.one).toEqual({ id: 1, name: "Ada Lovelace" });
  expect(answers["elysia"]?.created).toEqual({ id: 3, name: "Ada" });
});
