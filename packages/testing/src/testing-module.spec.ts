import { describe, expect, test } from "bun:test";
import {
  Controller,
  createToken,
  Get,
  HttpAdapterHost,
  Inject,
  Injectable,
  LOGGER,
  Module,
  provideFactory,
  provideValue,
  Scope,
  type LoggerService,
} from "@aponiajs/common";
import { Elysia } from "elysia";
import { Test } from "./index.ts";

const DATABASE_TOKEN = createToken<DatabaseService>("test.database");

interface DatabaseService {
  query(sql: string): string[];
}

@Injectable()
class RealDatabaseService implements DatabaseService {
  query(_sql: string): string[] {
    return ["real-1", "real-2"];
  }
}

@Injectable()
class UsersService {
  constructor(@Inject(DATABASE_TOKEN) readonly db: DatabaseService) {}

  getUsers(): string[] {
    return this.db.query("SELECT * FROM users");
  }
}

@Controller("/users")
class UsersController {
  constructor(readonly usersService: UsersService) {}

  @Get()
  list(): string[] {
    return this.usersService.getUsers();
  }
}

@Module({
  providers: [provideValue(DATABASE_TOKEN, new RealDatabaseService())],
  exports: [DATABASE_TOKEN],
})
class DatabaseModule {}

@Module({
  imports: [DatabaseModule],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
class UsersModule {}

describe("Test.createTestingModule", () => {
  test("compiles testing module from metadata and resolves providers via get()", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [UsersModule],
    }).compile();

    const usersService = moduleRef.get(UsersService);
    expect(usersService).toBeInstanceOf(UsersService);
    expect(usersService.getUsers()).toEqual(["real-1", "real-2"]);
  });

  test("compiles testing module from root module class directly", async () => {
    const moduleRef = await Test.createTestingModule(UsersModule).compile();

    const usersService = moduleRef.get(UsersService);
    expect(usersService).toBeInstanceOf(UsersService);
    expect(usersService.getUsers()).toEqual(["real-1", "real-2"]);
  });

  test("overrides provider with useValue", async () => {
    const mockDb: DatabaseService = {
      query: () => ["mock-user-1", "mock-user-2"],
    };

    const moduleRef = await Test.createTestingModule({
      imports: [UsersModule],
    })
      .overrideProvider(DATABASE_TOKEN)
      .useValue(mockDb)
      .compile();

    const usersService = moduleRef.get(UsersService);
    expect(usersService.getUsers()).toEqual(["mock-user-1", "mock-user-2"]);
    expect(moduleRef.get(DATABASE_TOKEN)).toBe(mockDb);
  });

  test("overrides provider with useFactory (both object and function signatures)", async () => {
    // Object signature
    const moduleRef1 = await Test.createTestingModule({
      imports: [UsersModule],
    })
      .overrideProvider(DATABASE_TOKEN)
      .useFactory({ factory: () => ({ query: () => ["factory-mock-1"] }) })
      .compile();

    expect(moduleRef1.get(UsersService).getUsers()).toEqual(["factory-mock-1"]);

    // Function signature
    const moduleRef2 = await Test.createTestingModule({
      imports: [UsersModule],
    })
      .overrideProvider(DATABASE_TOKEN)
      .useFactory(() => ({ query: () => ["factory-mock-2"] }))
      .compile();

    expect(moduleRef2.get(UsersService).getUsers()).toEqual(["factory-mock-2"]);
  });

  test("overrides provider with useClass", async () => {
    class MockDatabaseService implements DatabaseService {
      query(): string[] {
        return ["class-mock-1"];
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [UsersModule],
    })
      .overrideProvider(DATABASE_TOKEN)
      .useClass(MockDatabaseService)
      .compile();

    const usersService = moduleRef.get(UsersService);
    expect(usersService.getUsers()).toEqual(["class-mock-1"]);
    expect(moduleRef.get(DATABASE_TOKEN)).toBeInstanceOf(MockDatabaseService);
  });

  test("resolves unexported provider within an imported module for unit testing", async () => {
    const internalToken = createToken<string>("internal.token");

    @Module({
      providers: [provideValue(internalToken, "secret-internal-value")],
      // internalToken is intentionally NOT exported
    })
    class InternalModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [InternalModule],
    }).compile();

    expect(moduleRef.get(internalToken)).toBe("secret-internal-value");
  });

  test("resolves scoped providers via resolve(token, context)", async () => {
    let count = 0;

    @Injectable({ scope: Scope.TRANSIENT })
    class TransientItem {
      readonly id = ++count;
    }

    let reqCount = 0;
    @Injectable({ scope: Scope.REQUEST })
    class RequestItem {
      readonly id = ++reqCount;
    }

    const moduleRef = await Test.createTestingModule({
      providers: [TransientItem, RequestItem],
    }).compile();

    const t1 = await moduleRef.resolve(TransientItem);
    const t2 = await moduleRef.resolve(TransientItem);
    expect(t1).not.toBe(t2);

    const ctx1 = { id: 1 };
    const ctx2 = { id: 2 };
    const r1A = await moduleRef.resolve(RequestItem, ctx1);
    const r1B = await moduleRef.resolve(RequestItem, ctx1);
    const r2 = await moduleRef.resolve(RequestItem, ctx2);
    expect(r1A).toBe(r1B);
    expect(r1A).not.toBe(r2);
  });

  test("mounts the compiled singleton and shares startup and teardown between the module and app", async () => {
    const hooks: string[] = [];
    let factories = 0;
    const moduleRef = await Test.createTestingModule({ imports: [UsersModule] })
      .overrideProvider(DATABASE_TOKEN)
      .useFactory(() => {
        factories++;
        const names = ["first"];
        return {
          query: () => names,
          async onModuleInit() {
            hooks.push("init");
          },
          onApplicationBootstrap() {
            hooks.push("bootstrap");
          },
          beforeApplicationShutdown() {
            hooks.push("beforeShutdown");
          },
          onModuleDestroy() {
            hooks.push("destroy");
          },
          onApplicationShutdown() {
            hooks.push("shutdown");
          },
        };
      })
      .compile();

    const users = moduleRef.get(UsersService);
    users.getUsers().push("same-instance");
    expect(hooks).toEqual([]);
    const options = { prefix: "/api", elysia: { precompile: false } } as const;
    const [app, sameApp] = await Promise.all([
      moduleRef.createAponiaApplication(options),
      moduleRef.createAponiaApplication(options),
    ]);
    try {
      expect(sameApp).toBe(app);
      expect(app.get(UsersService)).toBe(users);
      expect(factories).toBe(1);

      const request = () => new Request("http://localhost/api/users");
      const native = app.getNativeApplication();
      const direct = await native.handle(request());
      expect(direct.status).toBe(200);
      expect(await direct.json()).toEqual(["first", "same-instance"]);
      expect(hooks).toEqual(["init", "bootstrap"]);
      await Promise.all([app.init(), app.init()]);
      expect(app.getNativeApplication()).toBe(native);
      expect(await (await app.handle(request())).json()).toEqual(["first", "same-instance"]);
    } finally {
      await app.close();
      await moduleRef.close();
    }
    expect(hooks).toEqual(["init", "bootstrap", "beforeShutdown", "destroy", "shutdown"]);
  });

  test("retries eager creation with corrected options before startup", async () => {
    const moduleRef = await Test.createTestingModule(UsersModule).compile();
    const users = moduleRef.get(UsersService);
    try {
      const attempt = await moduleRef
        .createAponiaApplication({ prefix: "?invalid" })
        .catch((error: unknown) => error);
      expect(attempt).toMatchObject({ code: "INVALID_CONFIGURATION_VALUE" });
      const app = await moduleRef.createAponiaApplication({ prefix: "/fixed" });
      expect(app.get(UsersService)).toBe(users);
      const response = await app
        .getNativeApplication()
        .handle(new Request("http://localhost/fixed/users"));
      expect(await response.json()).toEqual(["real-1", "real-2"]);
    } finally {
      await moduleRef.close();
    }
  });

  test("only tears down controllers constructed before a mount failure", async () => {
    const hooks: string[] = [];
    const failure = new Error("controller construction failed");

    @Controller("/constructed")
    class ConstructedController {
      onModuleInit() {
        hooks.push("init");
      }
      beforeApplicationShutdown() {
        hooks.push("beforeShutdown");
      }
      onModuleDestroy() {
        hooks.push("destroy");
      }
      onApplicationShutdown() {
        hooks.push("shutdown");
      }
    }

    @Controller("/failing")
    class FailingController {
      constructor() {
        hooks.push("failed");
        throw failure;
      }
    }

    @Controller("/not-constructed")
    class UnreachedController {
      constructor() {
        hooks.push("unreached");
      }
    }

    const moduleRef = await Test.createTestingModule({
      controllers: [ConstructedController, FailingController, UnreachedController],
    }).compile();
    expect(await moduleRef.createAponiaApplication().catch((error: unknown) => error)).toBe(
      failure,
    );
    await Promise.all([moduleRef.close(), moduleRef.close()]);
    expect(hooks).toEqual(["failed", "beforeShutdown", "destroy", "shutdown"]);
  });

  test("adopts the application logger for new injections and forwards logs from compiled providers", async () => {
    const lines: unknown[] = [];
    const record = (message: unknown) => {
      lines.push(message);
    };
    const logger: LoggerService = {
      log: record,
      fatal: record,
      warn: record,
      error: record,
      debug: record,
      verbose: record,
    };
    const token = createToken<LoggerService>("compiled.logger");
    @Controller("/logger")
    class LoggerController {
      constructor(@Inject(LOGGER) readonly injectedLogger: LoggerService) {}

      @Get()
      read() {
        return this.injectedLogger === logger;
      }
    }

    const moduleRef = await Test.createTestingModule({
      controllers: [LoggerController],
      providers: [provideFactory(token, [LOGGER], (injectedLogger) => injectedLogger)],
    }).compile();
    const earlyLogger = moduleRef.get(token);
    earlyLogger.log("before-mount");
    const app = await moduleRef.createAponiaApplication({ logger });
    try {
      expect(moduleRef.get(token)).toBe(earlyLogger);
      expect(moduleRef.get(LOGGER)).toBe(logger);
      expect(app.get(LOGGER)).toBe(logger);
      expect(await (await app.handle(new Request("http://localhost/logger"))).json()).toBe(true);
      earlyLogger.log("log");
      earlyLogger.fatal("fatal");
      earlyLogger.warn("warn");
      earlyLogger.error("error");
      earlyLogger.debug?.("debug");
      earlyLogger.verbose?.("verbose");
      expect(lines).not.toContain("before-mount");
      expect(lines.slice(-6)).toEqual(["log", "fatal", "warn", "error", "debug", "verbose"]);
    } finally {
      await app.close();
    }
  });

  test("retries a refused mount with corrected options, reusing the same container and native bindings", async () => {
    const moduleRef = await Test.createTestingModule(UsersModule).compile();
    const host = moduleRef.get(HttpAdapterHost);
    expect(() => host.httpAdapter).toThrow(
      expect.objectContaining({ code: "INVALID_NATIVE_APPLICATION" }),
    );

    const app = await moduleRef.createAponiaApplication({
      deferInit: true,
      elysia: { precompile: false },
      plugins: [new Elysia().get("/native", () => "plugin")],
    });
    const users = moduleRef.get(UsersService);
    try {
      app.setGlobalPrefix("?invalid");
      expect(await app.init().catch((error: unknown) => error)).toMatchObject({
        code: "INVALID_CONFIGURATION_VALUE",
      });
      expect(app.get(UsersService)).toBe(users);

      app.setGlobalPrefix("/api");
      expect(await app.listen(0)).toBe(app);
      expect(app.getHttpServer()).toBeDefined();
      expect(app.get(HttpAdapterHost)).toBe(host);
      expect(host.httpAdapter).toBe(app.getNativeApplication());
      const response = await app.handle(new Request("http://localhost/native"));
      expect(await response.text()).toBe("plugin");
      const route = await app.handle(new Request("http://localhost/api/users"));
      expect(await route.json()).toEqual(["real-1", "real-2"]);
    } finally {
      await moduleRef.close();
    }
    expect(app.getHttpServer()).toBeUndefined();
  });

  test("closes a prepared but uninitialized application without running startup hooks", async () => {
    const hooks: string[] = [];
    const token = createToken("uninitialized.fixture");
    const moduleRef = await Test.createTestingModule({
      providers: [
        provideValue(token, {
          onModuleInit: () => hooks.push("init"),
          onModuleDestroy: () => hooks.push("destroy"),
        }),
      ],
    }).compile();
    const app = await moduleRef.createAponiaApplication({ deferInit: true });

    await Promise.all([moduleRef.close(), app.close()]);
    expect(hooks).toEqual(["destroy"]);
    expect(await app.init().catch((error: unknown) => error)).toMatchObject({
      code: "INVALID_CONFIGURATION",
    });
    const reopening = moduleRef.createAponiaApplication();
    expect(await reopening.catch((error: unknown) => error)).toMatchObject({
      code: "INVALID_CONFIGURATION",
    });
  });

  test("does not replay failed startup hooks on the same compiled singleton", async () => {
    const failure = new Error("module startup failed");
    let started = 0;
    let destroyed = 0;
    @Controller("/startup")
    class StartupController {
      onModuleInit() {
        started++;
        throw failure;
      }
      onModuleDestroy() {
        destroyed++;
      }
    }
    const moduleRef = await Test.createTestingModule({
      controllers: [StartupController],
    }).compile();
    expect(await moduleRef.createAponiaApplication().catch((error: unknown) => error)).toBe(
      failure,
    );
    const retry = await moduleRef
      .createAponiaApplication({ prefix: "/another" })
      .catch((error: unknown) => error);
    expect(retry).toBe(failure);
    await moduleRef.close();
    await moduleRef.close();
    expect(started).toBe(1);
    expect(destroyed).toBe(1);
  });

  test("runs lifecycle onModuleDestroy hooks on close() and is idempotent", async () => {
    let destroyed = 0;
    class DestroyTracker {
      onModuleDestroy() {
        destroyed++;
      }
    }
    const token = createToken<DestroyTracker>("destroy.tracker");

    const moduleRef = await Test.createTestingModule({
      providers: [provideValue(token, new DestroyTracker())],
    }).compile();

    expect(destroyed).toBe(0);
    await moduleRef.close();
    expect(destroyed).toBe(1);
    await moduleRef.close();
    expect(destroyed).toBe(1);
  });

  test("throws MISSING_PROVIDER when overriding a non-existent provider", async () => {
    const missingToken = createToken<string>("missing.token");

    let failure: unknown;
    try {
      await Test.createTestingModule({
        imports: [UsersModule],
      })
        .overrideProvider(missingToken)
        .useValue("nope")
        .compile();
    } catch (error) {
      failure = error;
    }

    expect(failure).toMatchObject({
      code: "MISSING_PROVIDER",
      details: { token: "missing.token" },
    });
  });

  test("resolves an unexported provider through resolve() as well", async () => {
    const internalToken = createToken<string>("resolve.internal");

    @Module({
      providers: [provideValue(internalToken, "internal-value")],
    })
    class InternalModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [InternalModule],
    }).compile();

    expect(await moduleRef.resolve(internalToken)).toBe("internal-value");
  });

  test("overrides a provider with an alias through useExisting", async () => {
    const primary = createToken<string>("alias.primary");
    const secondary = createToken<string>("alias.secondary");
    const moduleRef = await Test.createTestingModule({
      providers: [
        provideValue(primary, "primary-value"),
        provideValue(secondary, "secondary-value"),
      ],
    })
      .overrideProvider(primary)
      .useExisting(secondary)
      .compile();

    expect(moduleRef.get(primary)).toBe("secondary-value");
    expect(moduleRef.get(secondary)).toBe("secondary-value");
  });
});
