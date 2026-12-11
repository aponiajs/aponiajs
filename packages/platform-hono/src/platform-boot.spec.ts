import { describe, expect, test } from "bun:test";
import {
  APP_FILTER,
  APP_GUARD,
  APP_INTERCEPTOR,
  AponiaError,
  RolesGuard,
  SetMetadata,
  UseFilters,
  UseGuards,
  Controller,
  Get,
  Injectable,
  Module,
  Scope,
  createToken,
  frameworkVersion,
  provideValue,
  type CanActivate,
  type ExceptionFilter,
  type LoggerService,
  type BeforeApplicationShutdown,
  type Interceptor,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnModuleDestroy,
  type OnModuleInit,
  type OnPluginDestroy,
  type OnPluginInit,
} from "@aponiajs/common";
import { RequestContextModule } from "@aponiajs/core";
import { createBootstrapFactory } from "./application/bootstrap.ts";
import { fakeHost } from "../test/fixtures/fake-host.ts";

interface FakeApp {
  readonly name: string;
}

const order: string[] = [];

@Injectable()
class Intercepting implements Interceptor {
  interceptAfter(): unknown {
    return undefined;
  }
}

@Injectable()
class ShutdownSignal implements BeforeApplicationShutdown {
  beforeApplicationShutdown(signal?: string): void {
    order.push(`before:${signal ?? "none"}`);
  }
}

@Injectable()
class Teardown implements OnPluginDestroy, OnModuleDestroy, OnApplicationShutdown {
  onPluginDestroy(): void {
    order.push("plugin-destroy");
  }

  onModuleDestroy(): void {
    order.push("destroy");
  }

  onApplicationShutdown(): void {
    order.push("shutdown");
  }
}

@Injectable()
class DenyAll implements CanActivate {
  canActivate(): boolean {
    return false;
  }
}

@Injectable()
class Everything implements ExceptionFilter {
  catch(error: unknown): Response {
    return new Response(String((error as Error).message), { status: 599 });
  }
}

const ID = createToken<number>("ID");

@Controller("scoped")
@Injectable({ scope: Scope.REQUEST })
class ScopedController {
  @Get()
  run(): number {
    return Math.floor(Date.now() / 1_000_000);
  }
}

@Controller("global")
class GlobalController {
  @Get()
  run(): string {
    return "global";
  }
}

@Module({
  controllers: [GlobalController],
  providers: [
    DenyAll,
    Everything,
    Intercepting,
    ShutdownSignal,
    Teardown,
    provideValue(APP_GUARD, DenyAll),
    provideValue(APP_FILTER, Everything),
    provideValue(APP_INTERCEPTOR, Intercepting),
    provideValue(ID, 7),
  ],
})
class GuardedModule {}

@Module({ controllers: [ScopedController] })
class ScopedModule {}

describe("the platform boot", () => {
  test("runs the shutdown passes in order on close", async () => {
    order.length = 0;
    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(GuardedModule);
    await application.close();

    expect(order).toEqual(["before:none", "plugin-destroy", "destroy", "shutdown"]);
  });

  test("accepts a global enhancer declared as an instance or a list", async () => {
    @Controller("instances")
    class InstanceController {
      @Get()
      run(): string {
        return "ok";
      }
    }

    @Module({
      controllers: [InstanceController],
      providers: [
        provideValue(APP_GUARD, [new DenyAll()]),
        provideValue(APP_INTERCEPTOR, new Intercepting()),
      ],
    })
    class InstanceModule {}

    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(InstanceModule);
    const response = await application.handle(new Request("http://localhost/instances"));

    expect(response.status).toBe(403);
    await application.close();
  });

  test("resolves a filter a controller declares", async () => {
    @Controller("filtered")
    @UseFilters(Everything)
    class FilteredController {
      @Get()
      run(): never {
        throw new Error("declared filter");
      }
    }

    @Module({ controllers: [FilteredController], providers: [Everything] })
    class FilteredModule {}

    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(FilteredModule);
    const response = await application.handle(new Request("http://localhost/filtered"));

    expect(response.status).toBe(599);
    expect(await response.text()).toBe("declared filter");
    await application.close();
  });

  test("applies a global guard to every route", async () => {
    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(GuardedModule);
    const response = await application.handle(new Request("http://localhost/global"));

    expect(response.status).toBe(403);
    await application.close();
  });

  test("offers an unhandled failure to a global filter", async () => {
    @Controller("plain")
    class PlainController {
      @Get()
      run(): never {
        throw new Error("boom");
      }
    }

    @Module({
      controllers: [PlainController],
      providers: [Everything, provideValue(APP_FILTER, Everything)],
    })
    class FailingModule {}

    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(FailingModule);
    const response = await application.handle(new Request("http://localhost/plain"));

    expect(response.status).toBe(599);
    expect(await response.text()).toBe("boom");
    await application.close();
  });

  test("constructs a request-scoped controller per request", async () => {
    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(ScopedModule);
    const first = await application.handle(new Request("http://localhost/scoped"));
    const second = await application.handle(new Request("http://localhost/scoped"));

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    await application.close();
  });

  test("runs onPluginInit after onModuleInit and before onApplicationBootstrap", async () => {
    const calls: string[] = [];

    @Injectable()
    class PluginService implements OnModuleInit, OnPluginInit, OnApplicationBootstrap {
      onModuleInit(): void {
        calls.push("init");
      }

      onPluginInit(): void {
        calls.push("plugin-init");
      }

      onApplicationBootstrap(): void {
        calls.push("bootstrap");
      }
    }

    @Module({ providers: [PluginService] })
    class PluginModule {}

    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(PluginModule);

    expect(calls).toEqual(["init", "plugin-init", "bootstrap"]);
    await application.close();
  });

  test("checks the request context is still open when resolving a request-scoped controller", async () => {
    @Module({
      imports: [RequestContextModule.forRoot({ header: "x-boot-id" })],
      controllers: [ScopedController],
    })
    class RequestContextScopedModule {}

    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(RequestContextScopedModule);
    const response = await application.handle(new Request("http://localhost/scoped"));

    expect(response.status).toBe(200);
    await application.close();
  });

  test("resolves a token through the application", async () => {
    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(GuardedModule);

    expect(application.get(ID)).toBe(7);
    await application.close();
  });

  test("lets an application adjust the native instance before mounting", async () => {
    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(GuardedModule, {
      configureNative: (native) => ({ ...(native as FakeApp), name: "configured" }),
    });

    expect(application.getNativeApplication().name).toBe("configured");
    await application.close();
  });

  test("declines through tryHandle and reports the platform name", async () => {
    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(ScopedModule);

    expect(await application.tryHandle(new Request("http://localhost/none"))).toBeUndefined();
    expect(application.platform).toBe("fake");
    await application.close();
  });
});

describe("strict code generation and route authorization", () => {
  @Controller("admin")
  class AdminController {
    @Get()
    @SetMetadata("roles", ["admin"])
    list(): string {
      return "users";
    }
  }

  @UseGuards(RolesGuard)
  @Controller("guarded-admin")
  class GuardedAdminController {
    @Get()
    @SetMetadata("roles", ["admin"])
    list(): string {
      return "users";
    }
  }

  @Module({ controllers: [AdminController] })
  class UnguardedModule {}

  @Module({ controllers: [GuardedAdminController], providers: [RolesGuard] })
  class GuardedAdminModule {}

  async function captureAponiaError(run: () => Promise<unknown>): Promise<AponiaError> {
    try {
      await run();
    } catch (error) {
      if (error instanceof AponiaError) {
        return error;
      }
      throw error;
    }
    throw new Error("Expected the operation to throw an AponiaError.");
  }

  test("refuses a route with no generated invoker when strict code generation is enabled", async () => {
    const factory = createBootstrapFactory(fakeHost());

    const error = await captureAponiaError(() =>
      factory.create(GuardedModule, { strictCodegen: true }),
    );

    expect(error.code).toBe("UNSAFE_CODE_GENERATION");
    expect(error.message).toContain("has no generated invoker");
  });

  test("boots under strict code generation with a generated invoker artifact", async () => {
    @Controller("strict")
    class StrictController {
      @Get()
      read(): string {
        return "compiled";
      }
    }

    @Module({ controllers: [StrictController] })
    class StrictModule {}

    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(StrictModule, {
      logger: false,
      strictCodegen: true,
      singlePassPipeline: true,
      fastDispatch: false,
      invokers: Object.freeze({
        framework: frameworkVersion,
        elysia: null,
        invokers: new Map([[StrictController, () => new Map([["read", () => "generated"]])]]),
      }),
    });

    // The marker proves the generated binding served the request: the
    // handler itself returns "compiled".
    const response = await application.handle(new Request("http://localhost/strict"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("generated");
    await application.close();
  });

  test("boots under strict code generation with the decorated fallback, logging the route", async () => {
    @Controller("strict")
    class StrictController {
      @Get()
      read(): string {
        return "compiled";
      }
    }

    @Module({ controllers: [StrictController] })
    class StrictModule {}

    const lines: string[] = [];
    const logger: LoggerService = {
      log: (message) => {
        lines.push(String(message));
      },
      fatal: () => {},
      error: () => {},
      warn: () => {},
    };
    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(StrictModule, {
      logger,
      strictCodegen: true,
      allowDecoratedFallback: true,
      fastDispatch: false,
    });

    const response = await application.handle(new Request("http://localhost/strict"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("compiled");
    expect(lines.some((line) => line.includes("GET /strict"))).toBe(true);
    await application.close();
  });

  test("refuses a request-scoped controller when strict code generation is enabled", async () => {
    const factory = createBootstrapFactory(fakeHost());

    const error = await captureAponiaError(() =>
      factory.create(ScopedModule, { strictCodegen: true }),
    );

    expect(error.code).toBe("UNSAFE_CODE_GENERATION");
    expect(error.message).toContain("Request-scoped controller");
  });

  test("refuses to boot a route that declares roles with no authorization guard", async () => {
    const factory = createBootstrapFactory(fakeHost());

    const error = await captureAponiaError(() => factory.create(UnguardedModule));

    expect(error.code).toBe("UNGUARDED_AUTHORIZATION");
    expect(error.details).toEqual(
      expect.objectContaining({ controller: "AdminController", path: "/admin" }),
    );
  });

  test("boots a route that declares roles when RolesGuard runs for it", async () => {
    const factory = createBootstrapFactory(fakeHost());
    const application = await factory.create(GuardedAdminModule);

    // The guard enforces the declaration: an unauthenticated request is
    // refused 403 rather than reaching the handler.
    const response = await application.handle(new Request("http://localhost/guarded-admin"));
    expect(response.status).toBe(403);
    await application.close();
  });
});
