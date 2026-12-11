import { describe, expect, test } from "bun:test";
import {
  Controller,
  type CanActivate,
  type ClassToken,
  type ExecutionContext,
  type Interceptor,
  type MountedRoute,
  type PlatformRouteContext,
} from "@aponiajs/common";
import Type from "typebox";
import { createRouteHandler } from "./route-handler.ts";
import {
  SINGLE_PASS_STAGE_ORDER,
  compileSinglePassInvoker,
  createSinglePassRouteHandler,
  type GeneratedInvoker,
} from "./single-pass-pipeline.ts";

function makeContext(
  request: Request,
  extra: Partial<PlatformRouteContext> = {},
): PlatformRouteContext {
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
    ...extra,
  } as unknown as PlatformRouteContext;
}

function postJson(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const bodySchema = Type.Object({ name: Type.String() });
const querySchema = Type.Object({ n: Type.Number() });

interface MountParts {
  readonly propertyKey: string;
  readonly guards?: readonly CanActivate[];
  readonly interceptors?: readonly Interceptor[];
  readonly filters?: MountedRoute["filters"];
  readonly pipes?: MountedRoute["pipes"];
  readonly parameters?: MountedRoute["route"]["parameters"];
  readonly declaredParameterCount?: number;
  readonly schema?: MountedRoute["route"]["schema"];
  readonly serializer?: MountedRoute["route"]["serializer"];
  readonly view?: MountedRoute["route"]["view"];
  readonly sse?: true;
  readonly httpCode?: number;
  readonly responseHeaders?: Record<string, string>;
  readonly deprecation?: MountedRoute["route"]["deprecation"];
  readonly instance?: unknown;
  readonly resolveInstance?: MountedRoute["resolveInstance"];
  readonly method?: "GET" | "POST";
  readonly path?: string;
}

function makeMount(controller: ClassToken<unknown>, parts: MountParts): MountedRoute {
  const instance =
    parts.instance ?? new (controller as unknown as new () => Record<string, unknown>)();
  return {
    route: {
      method: parts.method ?? "GET",
      path: parts.path ?? `/${parts.propertyKey}`,
      propertyKey: parts.propertyKey,
      parameters: parts.parameters ?? [],
      declaredParameterCount: parts.declaredParameterCount ?? 0,
      pipes: [],
      enhancers: { guards: [], interceptors: [], filters: [] },
      schema: parts.schema,
      serializer: parts.serializer,
      view: parts.view,
      sse: parts.sse,
      httpCode: parts.httpCode,
      responseHeaders: parts.responseHeaders,
      deprecation: parts.deprecation,
    },
    controller: controller as never,
    instance,
    ...(parts.resolveInstance === undefined ? {} : { resolveInstance: parts.resolveInstance }),
    guards: parts.guards ?? [],
    interceptors: parts.interceptors ?? [],
    filters: parts.filters ?? [],
    pipes: parts.pipes ?? [],
  };
}

@Controller("single-pass")
class SinglePassController {
  plain() {
    return { ok: true };
  }

  async asyncPlain() {
    return { ok: true };
  }

  async asyncFail() {
    throw new Error("async handler boom");
  }

  echo(ctx: PlatformRouteContext) {
    return { body: ctx.body, query: ctx.query, params: ctx.params };
  }

  fail() {
    throw new Error("handler boom");
  }
}

describe("single-pass pipeline contract", () => {
  test("SINGLE_PASS_STAGE_ORDER is match, guard, decode, handler, serialize", () => {
    expect([...SINGLE_PASS_STAGE_ORDER]).toEqual([
      "match",
      "guard",
      "decode",
      "handler",
      "serialize",
    ]);
    expect(Object.isFrozen(SINGLE_PASS_STAGE_ORDER)).toBe(true);
  });

  test("compileSinglePassInvoker returns a GeneratedInvoker that answers a route", async () => {
    const mount = makeMount(SinglePassController, { propertyKey: "plain" });
    const invoker: GeneratedInvoker = compileSinglePassInvoker(mount, {
      store: {},
      globalPipes: [],
      maxBodyBytes: 1024,
      renderView: undefined,
      logger: undefined,
      requestHooks: [],
    });
    const response = await invoker(makeContext(new Request("http://localhost/plain")));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });
});

describe("single-pass pipeline guard before decode", () => {
  const denyGuard: CanActivate = { canActivate: () => false };
  const allowGuard: CanActivate = { canActivate: () => true };

  test("a denied POST with an invalid body answers 403 on the new pipeline and 422 on the old one", async () => {
    const mount = makeMount(SinglePassController, {
      propertyKey: "echo",
      method: "POST",
      path: "/echo",
      guards: [denyGuard],
      schema: { body: bodySchema },
      declaredParameterCount: 1,
    });
    const ctx = makeContext(postJson("/echo", { name: 42 }));

    const oldResponse = await createRouteHandler(mount, { routes: [mount] })(
      makeContext(postJson("/echo", { name: 42 })),
    );
    expect(oldResponse.status).toBe(422);

    const newResponse = await createSinglePassRouteHandler(mount, { routes: [mount] })(ctx);
    expect(newResponse.status).toBe(403);
    expect(await newResponse.json()).toMatchObject({ status: 403, code: "FORBIDDEN" });
  });

  test("an allowed POST with an invalid body still answers 422", async () => {
    const mount = makeMount(SinglePassController, {
      propertyKey: "echo",
      method: "POST",
      path: "/echo",
      guards: [allowGuard],
      schema: { body: bodySchema },
      declaredParameterCount: 1,
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(postJson("/echo", { name: 42 })),
    );
    expect(response.status).toBe(422);
  });

  test("a denied GET with an invalid query answers 403 without running validation", async () => {
    const mount = makeMount(SinglePassController, {
      propertyKey: "echo",
      guards: [denyGuard],
      schema: { query: querySchema },
      declaredParameterCount: 1,
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/echo?n=not-a-number")),
    );
    expect(response.status).toBe(403);
  });

  test("a guard that declares needsBody reads the validated body, and an invalid body still refuses it with 422", async () => {
    let seenBody: unknown = "not-called";
    const bodyGuard: CanActivate & { readonly needsBody: boolean } = {
      needsBody: true,
      canActivate: (context: ExecutionContext) => {
        seenBody = context.switchToHttp().getRequest().body;
        return true;
      },
    };
    const mount = makeMount(SinglePassController, {
      propertyKey: "echo",
      method: "POST",
      path: "/echo",
      guards: [bodyGuard],
      schema: { body: bodySchema },
      declaredParameterCount: 1,
    });
    const handler = createSinglePassRouteHandler(mount, { routes: [mount] });
    const ok = await handler(makeContext(postJson("/echo", { name: "item" })));
    expect(ok.status).toBe(200);
    expect(seenBody).toEqual({ name: "item" });

    seenBody = "not-called";
    const bad = await handler(makeContext(postJson("/echo", { name: 42 })));
    expect(bad.status).toBe(422);
    expect(seenBody).toBe("not-called");
  });

  test("a guard without needsBody sees an undefined body on the new pipeline", async () => {
    let seenBody: unknown = "not-called";
    const rawGuard: CanActivate = {
      canActivate: (context: ExecutionContext) => {
        seenBody = context.switchToHttp().getRequest().body;
        return true;
      },
    };
    const mount = makeMount(SinglePassController, {
      propertyKey: "echo",
      method: "POST",
      path: "/echo",
      guards: [rawGuard],
      schema: { body: bodySchema },
      declaredParameterCount: 1,
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(postJson("/echo", { name: "item" })),
    );
    expect(response.status).toBe(200);
    expect(seenBody).toBeUndefined();
  });
});

describe("single-pass pipeline zero-arg fast path", () => {
  test("a route with no guard, pipe, interceptor, filter, or validator answers synchronously", () => {
    const mount = makeMount(SinglePassController, { propertyKey: "plain" });
    const handler = createSinglePassRouteHandler(mount, { routes: [mount] });
    const response = handler(makeContext(new Request("http://localhost/plain")));
    expect(response instanceof Promise).toBe(false);
    expect((response as Response).status).toBe(200);
  });

  test("the fast path still applies the route status, headers, and deprecation", () => {
    const mount = makeMount(SinglePassController, {
      propertyKey: "plain",
      httpCode: 201,
      responseHeaders: { "x-fast": "yes" },
      deprecation: { sunset: "Sat, 01 Jan 2028 00:00:00 GMT", link: "https://example.test/old" },
    });
    const response = createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/plain")),
    ) as Response;
    expect(response.status).toBe(201);
    expect(response.headers.get("x-fast")).toBe("yes");
    expect(response.headers.get("deprecation")).toBe("true");
    expect(response.headers.get("sunset")).toBe("Sat, 01 Jan 2028 00:00:00 GMT");
    expect(response.headers.get("link")).toBe('<https://example.test/old>; rel="deprecation"');
  });

  test("the fast path maps an async handler resolution through the response builder", async () => {
    const mount = makeMount(SinglePassController, { propertyKey: "asyncPlain" });
    const handler = createSinglePassRouteHandler(mount, { routes: [mount] });
    const response = await handler(makeContext(new Request("http://localhost/asyncPlain")));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  test("the fast path maps an async handler rejection through the failure path", async () => {
    const mount = makeMount(SinglePassController, { propertyKey: "asyncFail" });
    const handler = createSinglePassRouteHandler(mount, { routes: [mount] });
    const response = await handler(makeContext(new Request("http://localhost/asyncFail")));
    expect(response.status).toBe(500);
  });

  test("a throwing handler answers 500 through the declared filters", async () => {
    const mount = makeMount(SinglePassController, {
      propertyKey: "fail",
      filters: [
        {
          instance: { catch: () => new Response("filtered", { status: 418 }) },
          exceptions: [Error],
        },
      ],
    });
    // Filters disqualify the zero-arg fast path, so this runs the general path.
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/fail")),
    );
    expect(response.status).toBe(418);
  });
});

describe("single-pass pipeline interceptBefore short-circuit (B10)", () => {
  test("the old pipeline ignores an interceptBefore return value and still runs the handler", async () => {
    let handlerRan = false;
    const controller = class OldInterceptController {
      handle() {
        handlerRan = true;
        return { from: "handler" };
      }
    };
    const mount = makeMount(controller, {
      propertyKey: "handle",
      interceptors: [{ interceptBefore: () => ({ from: "interceptor" }) }],
    });
    const response = await createRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/handle")),
    );
    expect(handlerRan).toBe(true);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ from: "handler" });
  });

  test("the new pipeline short-circuits on an interceptBefore value and skips the handler", async () => {
    let handlerRan = false;
    const controller = class NewInterceptController {
      handle() {
        handlerRan = true;
        return { from: "handler" };
      }
    };
    const mount = makeMount(controller, {
      propertyKey: "handle",
      interceptors: [{ interceptBefore: () => ({ from: "interceptor" }) }],
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/handle")),
    );
    expect(handlerRan).toBe(false);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ from: "interceptor" });
  });

  test("the short-circuit value still runs through interceptAfter and the serializer", async () => {
    const seen: unknown[] = [];
    const controller = class ShortCircuitController {
      handle() {
        return { from: "handler" };
      }
    };
    const mount = makeMount(controller, {
      propertyKey: "handle",
      interceptors: [
        {
          interceptBefore: () => ({ from: "interceptor" }),
          interceptAfter: (_context: ExecutionContext, value: unknown) => {
            seen.push(value);
            return { ...(value as Record<string, unknown>), after: true };
          },
        },
      ],
      serializer: (value: unknown) => ({ serialized: value }),
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/handle")),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      serialized: { from: "interceptor", after: true },
    });
    expect(seen).toEqual([{ from: "interceptor" }]);
  });

  test("an async interceptBefore that resolves to undefined continues to the handler", async () => {
    let handlerRan = false;
    const controller = class AsyncInterceptController {
      handle() {
        handlerRan = true;
        return { ok: true };
      }
    };
    const mount = makeMount(controller, {
      propertyKey: "handle",
      interceptors: [{ interceptBefore: async () => undefined }],
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/handle")),
    );
    expect(handlerRan).toBe(true);
    expect(response.status).toBe(200);
  });

  test("an async interceptBefore that resolves to a value short-circuits", async () => {
    let handlerRan = false;
    const controller = class AsyncShortController {
      handle() {
        handlerRan = true;
        return { ok: true };
      }
    };
    const mount = makeMount(controller, {
      propertyKey: "handle",
      interceptors: [{ interceptBefore: async () => "short" }],
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/handle")),
    );
    expect(handlerRan).toBe(false);
    expect(await response.text()).toBe("short");
  });

  // A falsy short-circuit is still a short-circuit: only `undefined` means
  // "continue to the handler". `false`, `0`, and `null` are values the
  // interceptor chose to answer with, so the handler never runs and the
  // response carries the falsy value itself.
  for (const value of [false, 0, null] as const) {
    test(`a sync interceptBefore returning ${String(value)} short-circuits and answers with it`, async () => {
      let handlerRan = false;
      const controller = class FalsyShortController {
        handle() {
          handlerRan = true;
          return { ok: true };
        }
      };
      const mount = makeMount(controller, {
        propertyKey: "handle",
        interceptors: [{ interceptBefore: () => value }],
      });
      const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
        makeContext(new Request("http://localhost/handle")),
      );
      expect(handlerRan).toBe(false);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(value === null ? "" : String(value));
    });
  }

  for (const value of [false, 0, null] as const) {
    test(`an async interceptBefore resolving to ${String(value)} short-circuits and answers with it`, async () => {
      let handlerRan = false;
      const controller = class AsyncFalsyShortController {
        handle() {
          handlerRan = true;
          return { ok: true };
        }
      };
      const mount = makeMount(controller, {
        propertyKey: "handle",
        interceptors: [{ interceptBefore: async () => value }],
      });
      const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
        makeContext(new Request("http://localhost/handle")),
      );
      expect(handlerRan).toBe(false);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(value === null ? "" : String(value));
    });
  }

  test("the first short-circuit wins and later interceptBefore calls never run", async () => {
    const calls: string[] = [];
    const controller = class FirstWinsController {
      handle() {
        return { ok: true };
      }
    };
    const mount = makeMount(controller, {
      propertyKey: "handle",
      interceptors: [
        {
          interceptBefore: () => {
            calls.push("first");
            return "stop";
          },
        },
        {
          interceptBefore: () => {
            calls.push("second");
            return undefined;
          },
        },
      ],
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/handle")),
    );
    expect(calls).toEqual(["first"]);
    expect(await response.text()).toBe("stop");
  });

  test("an interceptor without interceptBefore still runs its interceptAfter", async () => {
    const controller = class AfterOnlyController {
      handle() {
        return { ok: true };
      }
    };
    const mount = makeMount(controller, {
      propertyKey: "handle",
      interceptors: [
        {
          interceptAfter: (_context: ExecutionContext, value: unknown) => ({
            ...(value as Record<string, unknown>),
            after: true,
          }),
        },
      ],
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/handle")),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, after: true });
  });

  test("an async interceptAfter replaces the value once it settles", async () => {
    const controller = class AsyncAfterController {
      handle() {
        return "handler";
      }
    };
    const mount = makeMount(controller, {
      propertyKey: "handle",
      interceptors: [
        {
          interceptAfter: async () => "async-after",
        },
      ],
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/handle")),
    );
    expect(await response.text()).toBe("async-after");
  });
});

describe("single-pass pipeline stages", () => {
  test("async guards, async validators, async pipes, and async handlers compose", async () => {
    const controller = class AsyncStagesController {
      echo(ctx: PlatformRouteContext) {
        return { q: ctx.query };
      }
    };
    const asyncSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: async (v: unknown) => ({ value: v }),
      },
    };
    const mount = makeMount(controller, {
      propertyKey: "echo",
      guards: [{ canActivate: async () => true }],
      schema: { query: asyncSchema },
      declaredParameterCount: 1,
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/echo?n=5"), { query: { n: "5" } }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ q: { n: "5" } });
  });

  test("a TypeBox query schema coerces through the new pipeline", async () => {
    const mount = makeMount(SinglePassController, {
      propertyKey: "echo",
      schema: { query: querySchema },
      declaredParameterCount: 1,
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/echo?n=42"), { query: { n: "42" } }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      body: undefined,
      query: { n: 42 },
      params: {},
    });
  });

  test("a throwing guard answers 500 and a throwing handler answers 500", async () => {
    const throwGuardMount = makeMount(SinglePassController, {
      propertyKey: "plain",
      guards: [
        {
          canActivate: () => {
            throw new Error("guard boom");
          },
        },
      ],
    });
    const guardResponse = await createSinglePassRouteHandler(throwGuardMount, {
      routes: [throwGuardMount],
    })(makeContext(new Request("http://localhost/plain")));
    expect(guardResponse.status).toBe(500);

    const failMount = makeMount(SinglePassController, { propertyKey: "fail" });
    const failResponse = await createSinglePassRouteHandler(failMount, { routes: [failMount] })(
      makeContext(new Request("http://localhost/fail")),
    );
    expect(failResponse.status).toBe(500);
  });

  test("a request-scoped controller resolves per request before the guard", async () => {
    const controller = class ScopedController {
      marker = "mount";
      who() {
        return { marker: this.marker };
      }
    };
    const resolved = new controller();
    resolved.marker = "resolved";
    const mount = makeMount(controller, {
      propertyKey: "who",
      instance: new controller(),
      resolveInstance: () => resolved,
      guards: [{ canActivate: () => true }],
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/who")),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ marker: "resolved" });
  });

  test("the guard loop runs sync then async guards in order on a request-scoped route", async () => {
    const order: string[] = [];
    const controller = class ScopedGuardController {
      who() {
        return { ok: true };
      }
    };
    const resolved = new controller();
    const mount = makeMount(controller, {
      propertyKey: "who",
      instance: new controller(),
      resolveInstance: () => resolved,
      guards: [
        {
          canActivate: () => {
            order.push("sync");
            return true;
          },
        },
        {
          canActivate: async () => {
            order.push("async");
            return true;
          },
        },
      ],
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/who")),
    );
    expect(response.status).toBe(200);
    expect(order).toEqual(["sync", "async"]);
  });

  test("the guard loop refuses with 403 on a sync guard, on a request-scoped route", async () => {
    const controller = class ScopedGuardController {
      who() {
        return { ok: true };
      }
    };
    const resolved = new controller();
    const mount = makeMount(controller, {
      propertyKey: "who",
      instance: new controller(),
      resolveInstance: () => resolved,
      guards: [{ canActivate: () => false }],
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/who")),
    );
    expect(response.status).toBe(403);
  });

  test("the guard loop refuses with 403 on an async guard, on a request-scoped route", async () => {
    const controller = class ScopedGuardController {
      who() {
        return { ok: true };
      }
    };
    const resolved = new controller();
    const mount = makeMount(controller, {
      propertyKey: "who",
      instance: new controller(),
      resolveInstance: () => resolved,
      guards: [{ canActivate: async () => false }],
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/who")),
    );
    expect(response.status).toBe(403);
  });

  test("an async Standard Schema body validator settles before the handler runs", async () => {
    const mount = makeMount(SinglePassController, {
      propertyKey: "echo",
      method: "POST",
      path: "/echo",
      schema: {
        body: {
          "~standard": {
            version: 1 as const,
            vendor: "test",
            validate: async (value: unknown) => ({
              value: { ...(value as Record<string, unknown>), stamped: true },
            }),
          },
        },
      },
      declaredParameterCount: 1,
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(postJson("/echo", { name: "item" })),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      body: { name: "item", stamped: true },
      query: {},
      params: {},
    });
  });

  test("a missing handler answers 500 with INVALID_CONTROLLER", async () => {
    const mount = makeMount(SinglePassController, { propertyKey: "doesNotExist" });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/doesNotExist")),
    );
    expect(response.status).toBe(500);
  });

  test("a view route without a renderer answers 500", async () => {
    const mount = makeMount(SinglePassController, {
      propertyKey: "plain",
      view: { template: "missing.html" },
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/plain")),
    );
    expect(response.status).toBe(500);
  });

  test("a view route with a renderer answers the rendered HTML", async () => {
    const mount = makeMount(SinglePassController, {
      propertyKey: "plain",
      view: { template: "hello.html" },
    });
    const response = await createSinglePassRouteHandler(mount, {
      routes: [mount],
      renderView: async (template: string) => `<h1>${template}</h1>`,
    })(makeContext(new Request("http://localhost/plain")));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toBe("<h1>hello.html</h1>");
  });

  test("an SSE route streams its events", async () => {
    const controller = class SseController {
      async *stream() {
        yield { data: "one" };
      }
    };
    const mount = makeMount(controller, {
      propertyKey: "stream",
      sse: true,
    });
    const response = await createSinglePassRouteHandler(mount, { routes: [mount] })(
      makeContext(new Request("http://localhost/stream")),
    );
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(await response.text()).toContain("one");
  });

  test("a request hook observes a handler failure", async () => {
    const errors: unknown[] = [];
    const mount = makeMount(SinglePassController, { propertyKey: "fail" });
    const response = await createSinglePassRouteHandler(mount, {
      routes: [mount],
      requestHooks: [
        {
          name: "test-hook",
          onError: (_request: Request, error: unknown) => {
            errors.push(error);
          },
        },
      ],
    })(makeContext(new Request("http://localhost/fail")));
    expect(response.status).toBe(500);
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe("handler boom");
  });
});

describe("single-pass pipeline hot path reflection", () => {
  test("the new pipeline calls Reflect.getMetadata zero times per request", async () => {
    const original = Reflect.getMetadata;
    let calls = 0;
    (Reflect as unknown as Record<string, unknown>).getMetadata = (...args: unknown[]) => {
      calls += 1;
      return (original as (...args: unknown[]) => unknown)(...args);
    };
    try {
      const mount = makeMount(SinglePassController, {
        propertyKey: "echo",
        guards: [{ canActivate: () => true }],
        schema: { query: querySchema },
        declaredParameterCount: 1,
      });
      const handler = createSinglePassRouteHandler(mount, { routes: [mount] });
      calls = 0;
      const response = await handler(
        makeContext(new Request("http://localhost/echo?n=7"), { query: { n: "7" } }),
      );
      expect(response.status).toBe(200);
      expect(calls).toBe(0);

      const fastMount = makeMount(SinglePassController, { propertyKey: "plain" });
      const fastHandler = createSinglePassRouteHandler(fastMount, { routes: [fastMount] });
      calls = 0;
      const fastResponse = fastHandler(makeContext(new Request("http://localhost/plain")));
      expect((fastResponse as Response).status).toBe(200);
      expect(calls).toBe(0);
    } finally {
      (Reflect as unknown as Record<string, unknown>).getMetadata = original;
    }
  });
});
