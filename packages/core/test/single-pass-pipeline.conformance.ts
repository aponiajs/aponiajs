import {
  SINGLE_PASS_STAGE_ORDER,
  compileSinglePassInvoker,
  createRouteExecutionRuntime,
  createSinglePassRouteHandler,
} from "../src/index.ts";
import type { MountedRoute, PlatformRouteContext } from "@aponiajs/common";

type VitePlusTest = typeof import("vite-plus/test");

declare const test: VitePlusTest["test"];
declare const expect: VitePlusTest["expect"];

class PlainController {
  plain(): string {
    return "ok";
  }
}

function makeContext(request: Request): PlatformRouteContext {
  return {
    request,
    path: new URL(request.url).pathname,
    body: undefined,
    query: {},
    params: {},
    headers: {},
    cookie: {},
    ip: undefined,
    host: "localhost",
    store: {},
    set: { headers: {} },
    status: (code: number, body?: unknown) => Response.json(body, { status: code }),
  } as unknown as PlatformRouteContext;
}

function makeMount(): MountedRoute {
  return {
    route: {
      method: "GET",
      path: "/plain",
      propertyKey: "plain",
      parameters: [],
      declaredParameterCount: 0,
      pipes: [],
      enhancers: { guards: [], interceptors: [], filters: [] },
      schema: undefined,
      serializer: undefined,
    },
    controller: PlainController,
    instance: new PlainController(),
    guards: [],
    interceptors: [],
    filters: [],
    pipes: [],
  };
}

test("the single-pass pipeline runs its stages in match, guard, decode, handler, serialize order", () => {
  expect(SINGLE_PASS_STAGE_ORDER).toEqual(["match", "guard", "decode", "handler", "serialize"]);
});

test("the Vite+ lane answers a zero-argument route through the single-pass invoker", async () => {
  const mount = makeMount();
  const invoker = compileSinglePassInvoker(mount, createRouteExecutionRuntime({ routes: [mount] }));
  const response = await invoker(makeContext(new Request("http://localhost/plain")));

  expect(response.status).toBe(200);
  expect(await response.text()).toBe("ok");
});

test("the Vite+ lane answers a zero-argument route through the single-pass route handler", () => {
  const mount = makeMount();
  const handler = createSinglePassRouteHandler(mount, { routes: [mount] });
  const response = handler(makeContext(new Request("http://localhost/plain")));

  expect(response instanceof Promise).toBe(false);
  expect((response as Response).status).toBe(200);
});
