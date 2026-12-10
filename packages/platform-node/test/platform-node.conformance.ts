import {
  Controller,
  Get,
  Injectable,
  Ip,
  MessageBody,
  Module,
  SubscribeMessage,
  WebSocketGateway,
  type CanActivate,
} from "@aponiajs/common";
import { WebSocket } from "ws";
import { AponiaFactory } from "../src/index.ts";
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

@Injectable()
class RefusingGuard implements CanActivate {
  canActivate(): boolean {
    return false;
  }
}

@Controller("surface")
class SurfaceController {
  @Get()
  read(): string {
    return "surface";
  }
}

@Module({ controllers: [SurfaceController], providers: [RefusingGuard] })
class SurfaceModule {}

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

test("boots on Node and answers a declared route", async () => {
  const application = await AponiaFactory.create(ConformanceModule, { logger: false });
  const response = await application.handle(new Request("http://localhost/greetings"));

  expect(response.status).toBe(200);
  expect(application.platform).toBe("node");
  await application.close();
});

test("declines a request it has no route for", async () => {
  const application = await AponiaFactory.create(ConformanceModule, { logger: false });

  expect(await application.tryHandle(new Request("http://localhost/none"))).toBeUndefined();
  await application.close();
});

test("the shared application surface applies a global guard and headers at init", async () => {
  const application = await AponiaFactory.create(SurfaceModule, { logger: false });
  try {
    expect((await application.handle(new Request("http://localhost/surface"))).status).toBe(200);

    application.useGlobalGuards(RefusingGuard).useSecurityHeaders();
    expect(await application.init()).toBe(application);

    const refused = await application.handle(new Request("http://localhost/surface"));
    expect(refused.status).toBe(403);
    expect(refused.headers.get("x-content-type-options")).toBe("nosniff");
  } finally {
    await application.close();
  }
});

test("listens on a real Node server and states it through getHttpServer", async () => {
  const application = await AponiaFactory.create(ConformanceModule, { logger: false });
  try {
    await application.listen(0);
    const server = application.getHttpServer();
    expect(server).not.toBeUndefined();
    expect(typeof (server as { listen: unknown }).listen).toBe("function");
    const response = await fetch(`${application.getUrl()}/greetings`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  } finally {
    await application.close();
  }
});

test("answers @Ip() from the socket address over the listener", async () => {
  const application = await AponiaFactory.create(ConformanceModule, { logger: false });
  try {
    await application.listen(0);
    // Fetch by IPv4 explicitly: `localhost` resolves to `::1` under Node's
    // fetch and to `127.0.0.1` under Bun's, and the address is the point.
    const port = new URL(application.getUrl()).port;
    const response = await fetch(`http://127.0.0.1:${port}/greetings/whoami`);
    const body = (await response.json()) as { readonly ip: string | null };
    expect(["127.0.0.1", "::ffff:127.0.0.1"]).toContain(body.ip);
  } finally {
    await application.close();
  }
});

test("upgrades a WebSocket over the listener and echoes the envelope", async () => {
  const application = await AponiaFactory.create(GatewayModule, { logger: false });
  try {
    await application.listen(0);
    const url = application.getUrl().replace("http://", "ws://");
    const client = new WebSocket(`${url}/ws`);
    try {
      await new Promise<void>((resolve, reject) => {
        client.once("open", () => resolve());
        client.once("error", (error) => reject(error));
      });
      const echoed = new Promise<{ readonly event: string; readonly data: unknown }>(
        (resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("Timed out waiting for a message.")),
            5000,
          );
          client.once("message", (data) => {
            clearTimeout(timer);
            const text = Buffer.isBuffer(data)
              ? data.toString("utf8")
              : Array.isArray(data)
                ? Buffer.concat(data).toString("utf8")
                : new TextDecoder().decode(data);
            resolve(JSON.parse(text) as { readonly event: string; readonly data: unknown });
          });
          client.once("error", (error) => {
            clearTimeout(timer);
            reject(error);
          });
        },
      );
      client.send(JSON.stringify({ event: "ping", data: "hello" }));
      expect(await echoed).toEqual({ event: "ping", data: "hello" });
    } finally {
      client.close();
    }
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
