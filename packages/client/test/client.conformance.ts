import { AponiaFactory as ElysiaFactory } from "@aponiajs/platform-elysia";
import { AponiaFactory as HonoFactory } from "@aponiajs/platform-hono";
import { AponiaFactory as H3Factory } from "@aponiajs/platform-h3";
import { routeMapArtifact } from "../../../examples/eden-treaty/src/routes.generated.ts";
import { AppModule } from "../../../examples/eden-treaty/src/app.module.ts";
import { createClient } from "../src/index.ts";
import type { ClientFetch, ClientResult, Treaty } from "../src/index.ts";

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

type VitePlusTest = typeof import("vite-plus/test");

declare const test: VitePlusTest["test"];
declare const expect: VitePlusTest["expect"];

type Equals<TLeft, TRight> =
  (<T>() => T extends TLeft ? 1 : 2) extends <T>() => T extends TRight ? 1 : 2 ? true : false;
type Expect<TAssertion extends true> = TAssertion;

/** The treaty the generated route map lowers to. */
type Client = Treaty<typeof routeMapArtifact>;
type UsersNode = Client["users"];

/**
 * The compile-time half of this lane: the contract a consumer writes against.
 *
 * The root carries only the routes the map declares. The `users` node carries
 * the two methods its routes declare and is callable with the `params` schema's
 * output, and the child it returns carries only the method the `:id` route
 * declares. The response types are the schemas' inferred outputs — the
 * TypeBox `t.Array` of the list route and the zod schemas of the detail and
 * create routes — so a release that changed a schema, or stopped inferring
 * one, fails this lane instead of an application.
 */
type ClientContractAssertions = [
  Expect<Equals<keyof Client, "users">>,
  Expect<Equals<Parameters<UsersNode>, [{ id: number }]>>,
  Expect<Equals<keyof ReturnType<UsersNode>, "get">>,
  Expect<
    Equals<Awaited<ReturnType<UsersNode["get"]>>, ClientResult<{ id: number; name: string }[]>>
  >,
  Expect<Equals<Parameters<UsersNode["post"]>[0], { name: string }>>,
  Expect<
    Equals<Awaited<ReturnType<UsersNode["post"]>>["data"], { id: number; name: string } | null>
  >,
  Expect<
    Equals<
      Awaited<ReturnType<ReturnType<UsersNode>["get"]>>["data"],
      { id: number; name: string } | null
    >
  >,
];

/** The barrel as a consumer's `import` sees it. */
type ClientBarrel = typeof import("../src/index.ts");

type ClientBarrelAssertions = [
  Expect<Equals<Extract<keyof ClientBarrel, "createClient">, "createClient">>,
  Expect<Equals<Extract<keyof ClientBarrel, "assertRouteMapFresh">, "assertRouteMapFresh">>,
  Expect<Equals<Extract<keyof ClientBarrel, "StaleRouteMapError">, "StaleRouteMapError">>,
  Expect<Equals<Extract<keyof ClientBarrel, "ClientRouteError">, "ClientRouteError">>,
];

const assertions: ClientContractAssertions = Array.from(
  { length: 7 },
  () => true,
) as ClientContractAssertions;
const barrelAssertions: ClientBarrelAssertions = Array.from(
  { length: 4 },
  () => true,
) as ClientBarrelAssertions;

test("keeps the contract assertions referenced", () => {
  expect(assertions).toHaveLength(7);
  expect(barrelAssertions).toHaveLength(4);
});

const client = createClient(routeMapArtifact, "http://localhost");

/**
 * The calls the type system refuses. Each line is a complete statement the
 * compiler must reject; the function is referenced below so `bun run check`
 * cannot silently drop it as unused.
 */
function assertInvalidCalls(): void {
  // @ts-expect-error — id must be a number, not a string.
  void client.users({ id: "42" }).get();
  // @ts-expect-error — no DELETE on /users.
  void client.users.delete();
  // @ts-expect-error — the body name must be a string.
  void client.users.post({ name: 42 });
  // @ts-expect-error — no route /users/:id/comments.
  void client.users({ id: 1 }).comments.get();
  // @ts-expect-error — no such top-level route.
  void client.admin.get();
}

test("refuses the invalid calls at compile time", () => {
  expect(assertInvalidCalls).toBeTypeOf("function");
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
      // `handle` rather than `listen`: this lane runs on Node, where Elysia 2
      // has no adapter and a listen throws. A request never opens a port, and
      // the treaty is a fetch over the response either way, so what this
      // package promises is fully observable here.
      const platformClient = createClient(routeMapArtifact, "http://localhost", {
        application,
        fetch: handleFetch((request) => application.handle(request)),
      });
      const list = await platformClient.users.get();
      const one = await platformClient.users({ id: 1 }).get();
      const created = await platformClient.users.post({ name: "Ada" });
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
