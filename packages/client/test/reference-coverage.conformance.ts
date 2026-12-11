import { createClient } from "../src/index.ts";
import type { ClientFetch, Treaty } from "../src/index.ts";
import { routeMapArtifact } from "../../../examples/reference/src/routes.generated.ts";

type VitePlusTest = typeof import("vite-plus/test");

declare const test: VitePlusTest["test"];
declare const expect: VitePlusTest["expect"];

/**
 * Type coverage for the `examples/reference` application: every one of its
 * five routes must type-check from the client. The routes are guarded, so
 * this file proves the treaty shape at compile time and the request shape at
 * runtime against a stub fetch; it never boots the application, and no guard
 * runs here. Runtime behavior of the guarded routes belongs to the reference
 * example's own e2e suite.
 */

type ReferenceTreaty = Treaty<typeof routeMapArtifact>;
type Equals<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

/**
 * The compile-time half of this lane: every one of the reference
 * application's five routes must type-check from the client. The tuple is
 * read through the `assertions` value below, so the compiler reports an
 * unused alias rather than silently dropping a case.
 */
type ReferenceContractAssertions = [
  Expect<Equals<keyof ReferenceTreaty, "auth" | "public" | "users">>,
  Expect<Equals<keyof ReferenceTreaty["users"], "audit" | "get" | "post">>,
  Expect<Equals<keyof ReferenceTreaty["auth"], "login">>,
  Expect<Equals<keyof ReferenceTreaty["public"], "ping">>,
  Expect<Equals<keyof ReferenceTreaty["users"]["audit"], "get">>,
  Expect<Equals<keyof ReferenceTreaty["auth"]["login"], "post">>,
  Expect<Equals<keyof ReferenceTreaty["public"]["ping"], "get">>,
  Expect<
    Equals<
      Parameters<ReferenceTreaty["auth"]["login"]["post"]>[0],
      { email: string; password: string }
    >
  >,
  Expect<
    Equals<
      Parameters<ReferenceTreaty["users"]["post"]>[0],
      {
        email: string;
        name: string;
        password: string;
        roles?: string[] | undefined;
      }
    >
  >,
];

const assertions: ReferenceContractAssertions = Array.from(
  { length: 9 },
  () => true,
) as ReferenceContractAssertions;

test("keeps the contract assertions referenced", () => {
  expect(assertions).toHaveLength(9);
});

function assertInvalidCalls(client: ReferenceTreaty): void {
  // @ts-expect-error Login needs both an email and a password
  void client.auth.login.post({ email: "ada@example.com" });
  // @ts-expect-error Create needs an email, a name, and a password
  void client.users.post({ name: "Ada" });
  // @ts-expect-error There is no DELETE on /users
  void client.users.delete();
  // @ts-expect-error There is no /users/:id route in the reference map
  void client.users({ id: 1 }).get();
  // @ts-expect-error There is no /auth route beside login
  void client.auth.logout.post({});
}

test("covers all five reference routes", async () => {
  expect(routeMapArtifact.routes).toHaveLength(5);
  expect(routeMapArtifact.declined).toHaveLength(0);

  const requests: Array<{ method: string; url: string; body: unknown }> = [];
  const fetchStub: ClientFetch = async (url, init) => {
    const target = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    requests.push({
      method: init?.method ?? "GET",
      url: target,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const client = createClient(routeMapArtifact, "http://localhost", { fetch: fetchStub });
  // The invalid calls above are compile-time assertions only: the function
  // is never invoked, so no invalid call runs.
  expect(assertInvalidCalls).toBeTypeOf("function");

  const ping = await client.public.ping.get();
  const list = await client.users.get();
  const audit = await client.users.audit.get();
  const created = await client.users.post({
    email: "ada@example.com",
    name: "Ada Lovelace",
    password: "analytical-engine",
  });
  const login = await client.auth.login.post({
    email: "ada@example.com",
    password: "analytical-engine",
  });

  expect(ping.status).toBe(200);
  expect(list.status).toBe(200);
  expect(audit.status).toBe(200);
  expect(created.status).toBe(200);
  expect(login.status).toBe(200);
  expect(requests).toEqual([
    { method: "GET", url: "http://localhost/public/ping", body: undefined },
    { method: "GET", url: "http://localhost/users", body: undefined },
    { method: "GET", url: "http://localhost/users/audit", body: undefined },
    {
      method: "POST",
      url: "http://localhost/users",
      body: {
        email: "ada@example.com",
        name: "Ada Lovelace",
        password: "analytical-engine",
      },
    },
    {
      method: "POST",
      url: "http://localhost/auth/login",
      body: { email: "ada@example.com", password: "analytical-engine" },
    },
  ]);
});
