import {
  Controller,
  Get,
  Injectable,
  MessageBody,
  Module,
  SubscribeMessage,
  WebSocketGateway,
} from "@aponiajs/common";
import { AponiaFactory, defineCloudflareWorker, toCloudflareHandler } from "../src/index.ts";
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

const emptyCtx = {};

test("boots on Cloudflare and answers a declared route", async () => {
  const application = await AponiaFactory.create(ConformanceModule, { logger: false });
  const response = await application.handle(new Request("http://localhost/greetings"));

  expect(response.status).toBe(200);
  expect(application.platform).toBe("cloudflare");
  await application.close();
});

test("declines a request it has no route for", async () => {
  const application = await AponiaFactory.create(ConformanceModule, { logger: false });

  expect(await application.tryHandle(new Request("http://localhost/none"))).toBeUndefined();
  await application.close();
});

test("answers through the Workers handler", async () => {
  const application = await AponiaFactory.create(ConformanceModule, { logger: false });
  try {
    const worker = defineCloudflareWorker(application);
    const response = await worker.fetch(new Request("http://localhost/greetings"), {}, emptyCtx);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  } finally {
    await application.close();
  }
});

test("answers an upgrade for a recorded gateway path with 426 through the handler", async () => {
  const application = await AponiaFactory.create(GatewayModule, { logger: false });
  try {
    const fetch = toCloudflareHandler(application);
    const response = await fetch(
      new Request("http://localhost/ws", {
        headers: { upgrade: "websocket", connection: "Upgrade" },
      }),
      {},
      emptyCtx,
    );
    expect(response.status).toBe(426);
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
