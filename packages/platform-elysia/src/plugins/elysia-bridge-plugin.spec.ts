import { describe, expect, test } from "bun:test";
import { Injectable, Module } from "@aponiajs/common";
import { Elysia } from "elysia";
import { AponiaFactory } from "../application/aponia.factory.ts";
import { inspectAponiaApplication } from "../inspection/application-inspection.ts";
import { aponiaVersion } from "../version.ts";
import { wrapElysiaPlugin } from "./elysia-bridge-plugin.ts";

function createEchoElysiaPlugin(options: { prefix: string }) {
  return new Elysia({ name: "echo-plugin" }).get(
    `${options.prefix}/ping`,
    () => "pong from native plugin",
  );
}

const EchoBridgeModule = wrapElysiaPlugin({
  name: "echo-bridge",
  plugin: createEchoElysiaPlugin,
});

@Injectable()
class PrefixService {
  readonly prefix = "/from-service";
}

@Module({ providers: [PrefixService], exports: [PrefixService] })
class PrefixModule {}

@Injectable()
class EchoOptionsFactory {
  constructor(private readonly prefixService: PrefixService) {}

  create() {
    return { prefix: this.prefixService.prefix };
  }
}

@Injectable()
class ExistingEchoOptionsFactory {
  create() {
    return { prefix: "/from-existing" };
  }
}

@Module({ providers: [ExistingEchoOptionsFactory], exports: [ExistingEchoOptionsFactory] })
class ExistingEchoFactoryModule {}

describe("wrapElysiaPlugin", () => {
  test("mounts native Elysia plugin routes seamlessly using forRoot", async () => {
    @Module({
      imports: [EchoBridgeModule.forRoot({ prefix: "/api" })],
    })
    class AppModule {}

    const app = await AponiaFactory.create(AppModule, { logger: false });

    try {
      const res = await app.handle(new Request("http://localhost/api/ping"));
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("pong from native plugin");
    } finally {
      await app.close();
    }
  });

  test("mounts native Elysia plugin routes using forRootAsync", async () => {
    @Module({
      imports: [
        EchoBridgeModule.forRootAsync({
          useFactory: () => ({ prefix: "/v2" }),
        }),
      ],
    })
    class AppModule {}

    const app = await AponiaFactory.create(AppModule, { logger: false });

    try {
      const res = await app.handle(new Request("http://localhost/v2/ping"));
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("pong from native plugin");
    } finally {
      await app.close();
    }
  });

  test("mounts native Elysia plugin routes using forRootAsync with useClass", async () => {
    @Module({
      imports: [
        PrefixModule,
        EchoBridgeModule.forRootAsync({
          imports: [PrefixModule],
          useClass: EchoOptionsFactory,
        }),
      ],
    })
    class AppModule {}

    const app = await AponiaFactory.create(AppModule, { logger: false });

    try {
      const res = await app.handle(new Request("http://localhost/from-service/ping"));
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("pong from native plugin");
    } finally {
      await app.close();
    }
  });

  test("mounts native Elysia plugin routes using forRootAsync with useExisting", async () => {
    @Module({
      imports: [
        ExistingEchoFactoryModule,
        EchoBridgeModule.forRootAsync({
          imports: [ExistingEchoFactoryModule],
          useExisting: ExistingEchoOptionsFactory,
        }),
      ],
    })
    class AppModule {}

    const app = await AponiaFactory.create(AppModule, { logger: false });

    try {
      const res = await app.handle(new Request("http://localhost/from-existing/ping"));
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("pong from native plugin");
    } finally {
      await app.close();
    }
  });

  test("carries the wrapped plugin as a full AponiaPlugin", () => {
    expect(EchoBridgeModule.metadata).toEqual({
      name: "echo-bridge",
      version: aponiaVersion,
    });
    expect(EchoBridgeModule.forRoot({ prefix: "/api" }).pluginMetadata).toEqual({
      name: "echo-bridge",
      version: aponiaVersion,
    });
    expect(
      EchoBridgeModule.forRootAsync({ useFactory: () => ({ prefix: "/v2" }) }).pluginMetadata,
    ).toEqual({ name: "echo-bridge", version: aponiaVersion });
  });

  test("lists the wrapped plugin in the application inspection", () => {
    @Module({ imports: [EchoBridgeModule.forRoot({ prefix: "/api" })] })
    class AppModule {}

    const inspection = inspectAponiaApplication(AppModule);
    const bridgeModule = inspection.modules.find(
      (module) => module.id === "PluginModule[echo-bridge]",
    );
    expect(bridgeModule?.pluginMetadata).toEqual({
      name: "echo-bridge",
      version: aponiaVersion,
    });
  });
});
