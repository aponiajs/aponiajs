import { expect, test } from "bun:test";
import { createBootstrapFactory } from "@aponiajs/core";
import { createDenoHost } from "@aponiajs/platform-deno";
import type {
  DenoHttpServer,
  DenoServeFunction,
  DenoServeHandlerInfo,
} from "@aponiajs/platform-deno";
import { AppModule } from "../src/app.module.ts";
import { createApplication, send } from "./application.ts";

/** A `Deno.serve` stand-in that captures the handler instead of binding a port. */
function createFakeServe(): {
  readonly serve: DenoServeFunction;
  handler:
    | ((request: Request, info: DenoServeHandlerInfo) => Response | Promise<Response>)
    | undefined;
  shutdownCalled: boolean;
} {
  const fake = {
    serve: ((options) => {
      fake.handler = options.handler;
      return {
        addr: {
          transport: "tcp" as const,
          hostname: "127.0.0.1",
          port: options.port === 0 ? 8123 : options.port,
        },
        finished: new Promise<void>(() => {}),
        shutdown: async () => {
          fake.shutdownCalled = true;
        },
      } satisfies DenoHttpServer;
    }) as DenoServeFunction,
    handler: undefined as
      | ((request: Request, info: DenoServeHandlerInfo) => Response | Promise<Response>)
      | undefined,
    shutdownCalled: false,
  };
  return fake;
}

test("serves a decorated route on the Deno platform", async () => {
  const application = await createApplication();
  const response = await send(application, "/greetings/ada");

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ message: "hello ada" });
  expect(application.platform).toBe("deno");

  await application.close();
});

test("answers the same route through an injected Deno.serve handler", async () => {
  const fake = createFakeServe();
  const factory = createBootstrapFactory(createDenoHost({ serve: fake.serve }));
  const application = await factory.create(AppModule, {
    logger: false,
    prefix: "/api",
    singlePassPipeline: true,
  });
  try {
    await application.listen(0);
    expect(application.getHttpServer()).not.toBeUndefined();
    const response = await fake.handler!(new Request("http://localhost/api/greetings/ada"), {
      remoteAddr: { transport: "tcp", hostname: "127.0.0.1", port: 52341 },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: "hello ada" });
  } finally {
    await application.close();
    expect(fake.shutdownCalled).toBe(true);
  }
});
