import { describe, expect, test } from "bun:test";
import { AponiaError, Injectable, Module, frameworkVersion } from "@aponiajs/common";
import { Elysia } from "elysia";
import { AponiaFactory } from "../application/aponia.factory.ts";
import { inspectAponiaApplication } from "../inspection/application-inspection.ts";
import { aponiaVersion } from "../version.ts";
import { PluginModule } from "./plugin.module.ts";

function pingPlugin(prefix: string) {
  return new Elysia().get(`${prefix}/ping`, () => "pong");
}

@Injectable()
class PrefixService {
  readonly prefix = "/from-service";
}

@Module({ providers: [PrefixService], exports: [PrefixService] })
class PrefixModule {}

@Injectable()
class PluginFactory {
  constructor(private readonly prefixService: PrefixService) {}

  create() {
    return pingPlugin(this.prefixService.prefix);
  }
}

@Injectable()
class ExistingPluginFactory {
  create() {
    return pingPlugin("/from-existing");
  }
}

@Module({ providers: [ExistingPluginFactory], exports: [ExistingPluginFactory] })
class ExistingFactoryModule {}

async function ping(application: Awaited<ReturnType<typeof AponiaFactory.create>>, path: string) {
  try {
    const response = await application.handle(new Request(`http://localhost${path}`));
    return { status: response.status, body: await response.text() };
  } finally {
    await application.close();
  }
}

describe("PluginModule.forRoot", () => {
  test("mounts an existing plugin value and carries its metadata", async () => {
    const registration = PluginModule.forRoot(pingPlugin("/ping"), { key: "ping" });
    expect(registration.pluginMetadata).toEqual({ name: "ping", version: aponiaVersion });
    expect(Object.isFrozen(registration)).toBe(true);

    @Module({ imports: [registration] })
    class AppModule {}

    const application = await AponiaFactory.create(AppModule, { logger: false });
    expect(await ping(application, "/ping/ping")).toEqual({ status: 200, body: "pong" });
  });

  test("lists the native plugin in the application inspection", () => {
    @Module({ imports: [PluginModule.forRoot(pingPlugin("/ping"), { key: "ping" })] })
    class AppModule {}

    const inspection = inspectAponiaApplication(AppModule);
    const pluginModule = inspection.modules.find((module) => module.id === "PluginModule[ping]");
    expect(pluginModule?.pluginMetadata).toEqual({ name: "ping", version: aponiaVersion });
  });
});

describe("PluginModule.forRootAsync", () => {
  test("mounts a plugin a factory promise builds", async () => {
    @Module({
      imports: [
        PluginModule.forRootAsync({
          key: "async-ping",
          useFactory: async () => pingPlugin("/async"),
        }),
      ],
    })
    class AppModule {}

    const application = await AponiaFactory.create(AppModule, { logger: false });
    expect(await ping(application, "/async/ping")).toEqual({ status: 200, body: "pong" });
  });

  test("mounts a plugin a factory class builds from its dependencies", async () => {
    @Module({
      imports: [
        PrefixModule,
        PluginModule.forRootAsync({
          key: "class-ping",
          imports: [PrefixModule],
          useClass: PluginFactory,
        }),
      ],
    })
    class AppModule {}

    const application = await AponiaFactory.create(AppModule, { logger: false });
    expect(await ping(application, "/from-service/ping")).toEqual({
      status: 200,
      body: "pong",
    });
  });

  test("mounts a plugin an existing provider builds", async () => {
    @Module({
      imports: [
        ExistingFactoryModule,
        PluginModule.forRootAsync({
          key: "existing-ping",
          imports: [ExistingFactoryModule],
          useExisting: ExistingPluginFactory,
        }),
      ],
    })
    class AppModule {}

    const application = await AponiaFactory.create(AppModule, { logger: false });
    expect(await ping(application, "/from-existing/ping")).toEqual({
      status: 200,
      body: "pong",
    });
  });
});

describe("PluginModule.register aliases", () => {
  test("register mounts the same registration as forRoot", async () => {
    @Module({ imports: [PluginModule.register(pingPlugin("/legacy"), { key: "legacy" })] })
    class AppModule {}

    const application = await AponiaFactory.create(AppModule, { logger: false });
    expect(await ping(application, "/legacy/ping")).toEqual({ status: 200, body: "pong" });
  });

  test("registerAsync mounts a plugin its factory builds from injected tokens", async () => {
    @Module({
      imports: [
        PrefixModule,
        PluginModule.registerAsync({
          key: "legacy-async",
          imports: [PrefixModule],
          inject: [PrefixService],
          useFactory: (prefixService: PrefixService) => pingPlugin(prefixService.prefix),
        }),
      ],
    })
    class AppModule {}

    const application = await AponiaFactory.create(AppModule, { logger: false });
    expect(await ping(application, "/from-service/ping")).toEqual({
      status: 200,
      body: "pong",
    });
  });
});

describe("plugin manifest validation at boot", () => {
  test("refuses a boot whose plugin manifest requires a newer framework", async () => {
    @Module({
      pluginMetadata: {
        name: "future",
        version: "1.0.0",
        peerDependencies: { "@aponiajs/core": "^2.0.0" },
      },
    })
    class FuturePluginModule {}

    @Module({ imports: [FuturePluginModule] })
    class AppModule {}

    let caught: unknown;
    try {
      await AponiaFactory.create(AppModule, { logger: false });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AponiaError);
    expect((caught as AponiaError).code).toBe("INVALID_CONFIGURATION");
    expect((caught as AponiaError).message).toContain('"future"');
    expect((caught as AponiaError).message).toContain('"@aponiajs/core"');
    expect((caught as AponiaError).message).toContain("^2.0.0");
  });

  test("boots a plugin whose manifest the framework version satisfies", async () => {
    @Module({
      pluginMetadata: {
        name: "current",
        version: "1.0.0",
        peerDependencies: { "@aponiajs/core": `^${frameworkVersion}` },
      },
    })
    class CurrentPluginModule {}

    @Module({ imports: [CurrentPluginModule] })
    class AppModule {}

    const application = await AponiaFactory.create(AppModule, { logger: false });
    await application.close();
  });
});
