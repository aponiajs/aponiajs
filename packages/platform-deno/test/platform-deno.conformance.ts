import {
  Controller,
  Get,
  Injectable,
  Ip,
  MessageBody,
  Module,
  SubscribeMessage,
  WebSocketGateway,
} from "@aponiajs/common";
import { createBootstrapFactory } from "@aponiajs/core";
import { AponiaFactory, createDenoHost, toDenoServeHandler } from "../src/index.ts";
import type {
  DenoHttpServer,
  DenoServeFunction,
  DenoServeHandlerInfo,
  DenoUpgradeWebSocketFunction,
} from "../src/index.ts";
import {
  conformanceCreate,
  platformConformanceCases,
} from "../../common/test/support/platform-contract.ts";

type VitePlusTest = typeof import("vite-plus/test");

declare const test: VitePlusTest["test"];
declare const expect: VitePlusTest["expect"];

@Controller("greetings")
class GreetingController {
  @Get()
  index(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("whoami")
  whoami(@Ip() ip: string | undefined): { readonly ip: string | null } {
    return { ip: ip ?? null };
  }
}

@Module({ controllers: [GreetingController] })
class ConformanceModule {}

@WebSocketGateway({ path: "/ws" })
@Injectable()
class EchoGateway {
  @SubscribeMessage("ping")
  ping(@MessageBody() data: unknown): unknown {
    return data;
  }
}

@Module({ providers: [EchoGateway] })
class GatewayModule {}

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

function serveInfo(hostname: string): DenoServeHandlerInfo {
  return { remoteAddr: { transport: "tcp", hostname, port: 52341 } };
}

/**
 * The `101 Switching Protocols` response a real upgrade returns.
 *
 * The `Response` constructor only accepts statuses 200–599, so the status
 * is set on the instance instead; the value is what the runtime returns, not
 * what the constructor can express.
 */
function switchingProtocols(): Response {
  const response = new Response(null, { status: 200 });
  return Object.defineProperty(response, "status", { value: 101 });
}

/** A `WebSocket` stand-in the injected upgrade returns. */
class FakeSocket extends EventTarget {
  readonly sent: string[] = [];

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.dispatchEvent(new Event("close"));
  }

  deliver(data: string): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

test("boots on Deno and answers a declared route", async () => {
  const application = await AponiaFactory.create(ConformanceModule, { logger: false });
  const response = await application.handle(new Request("http://localhost/greetings"));

  expect(response.status).toBe(200);
  expect(application.platform).toBe("deno");
  await application.close();
});

test("declines a request it has no route for", async () => {
  const application = await AponiaFactory.create(ConformanceModule, { logger: false });

  expect(await application.tryHandle(new Request("http://localhost/none"))).toBeUndefined();
  await application.close();
});

test("refuses to listen without the Deno runtime", async () => {
  const application = await AponiaFactory.create(ConformanceModule, { logger: false });
  try {
    const error = await application.listen(0).then(
      () => undefined,
      (caught: unknown) => caught as { readonly code?: unknown },
    );
    expect(error?.code).toBe("UNSUPPORTED_PLATFORM_FEATURE");
  } finally {
    await application.close();
  }
});

test("listens through an injected serve and answers @Ip() from its handler info", async () => {
  const fake = createFakeServe();
  const factory = createBootstrapFactory(createDenoHost({ serve: fake.serve }));
  const application = await factory.create(ConformanceModule, { logger: false });
  try {
    await application.listen(0);
    expect(application.getUrl()).toBe("http://localhost:8123");
    expect(application.getHttpServer()).not.toBeUndefined();
    const response = await fake.handler!(
      new Request("http://localhost/greetings/whoami"),
      serveInfo("203.0.113.9"),
    );
    const body = (await response.json()) as { readonly ip: string | null };
    expect(body.ip).toBe("203.0.113.9");
  } finally {
    await application.close();
    expect(fake.shutdownCalled).toBe(true);
  }
});

test("upgrades a WebSocket through an injected serve and upgrade", async () => {
  const fake = createFakeServe();
  const sockets: FakeSocket[] = [];
  const upgrade: DenoUpgradeWebSocketFunction = () => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return { socket: socket as unknown as WebSocket, response: switchingProtocols() };
  };
  const factory = createBootstrapFactory(
    createDenoHost({ serve: fake.serve, upgradeWebSocket: upgrade }),
  );
  const application = await factory.create(GatewayModule, { logger: false });
  try {
    await application.listen(0);
    const response = await fake.handler!(
      new Request("http://localhost/ws", {
        headers: { upgrade: "websocket", connection: "Upgrade" },
      }),
      serveInfo("127.0.0.1"),
    );
    expect(response.status).toBe(101);
    const socket = sockets[0]!;
    socket.deliver(JSON.stringify({ event: "ping", data: "hello" }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(socket.sent).toEqual([JSON.stringify({ event: "ping", data: "hello" })]);
  } finally {
    await application.close();
  }
});

test("toDenoServeHandler threads the peer address into @Ip()", async () => {
  const application = await AponiaFactory.create(ConformanceModule, { logger: false });
  try {
    const handler = toDenoServeHandler(application);
    const response = await handler(
      new Request("http://localhost/greetings/whoami"),
      serveInfo("203.0.113.5"),
    );
    const body = (await response.json()) as { readonly ip: string | null };
    expect(body.ip).toBe("203.0.113.5");
  } finally {
    await application.close();
  }
});

const sharedContractCreate = conformanceCreate((root, options) =>
  AponiaFactory.create(root, options),
);

for (const conformanceCase of platformConformanceCases) {
  test(`the shared platform contract: ${conformanceCase.name}`, async () => {
    await conformanceCase.run(sharedContractCreate);
  });
}
