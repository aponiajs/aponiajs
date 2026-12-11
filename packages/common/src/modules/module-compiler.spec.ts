import { describe, expect, test } from "bun:test";
import { AponiaError } from "../exceptions/aponia-error.ts";
import { Controller, Get, Inject, Injectable, Module } from "../decorators/decorators.ts";
import {
  type ModuleDefinition,
  type ModuleDefinitionWithUnloweredImports,
  type ModuleImportDescriptor,
} from "../interfaces/module.interface.ts";
import type { DynamicModule, ModuleImport } from "../interfaces/decorators.interface.ts";
import type { AponiaModuleDescriptorArtifact } from "../interfaces/module-descriptor-artifact.interface.ts";
import { compileRootModule, compileRootModuleAsync, HttpControllerKind } from "../index.ts";
import { isModuleDefinition } from "./module-definition.ts";
import { defineModule, dynamicModule } from "./module.ts";
import { provideValue } from "../providers/provider.ts";
import { createToken } from "../tokens/token.ts";

@Injectable()
class GreetingService {
  greet(): string {
    return "hello";
  }
}

@Controller("greetings")
class GreetingController {
  constructor(private readonly service: GreetingService) {}

  @Get()
  index(): string {
    return this.service.greet();
  }
}

@Module({ controllers: [GreetingController], providers: [GreetingService] })
class AppModule {}

/**
 * Narrows a compiled import to the lowered descriptor it must be: the
 * compiler only keeps descriptors in a compiled root's imports, and these
 * cases never produce a forward reference there.
 */
function loweredDefinition(
  entry: ModuleImport | ModuleImportDescriptor | undefined,
): ModuleDefinition | ModuleDefinitionWithUnloweredImports {
  if (!isModuleDefinition(entry)) {
    throw new Error("Expected the compiled import to be a lowered module definition.");
  }
  return entry;
}

describe("compileRootModule over a descriptor whose imports are not lowered yet", () => {
  const GREETING = createToken<string>("test.greeting");

  @Injectable()
  class GreeterService {
    constructor(@Inject(GREETING) private readonly greeting: string) {}

    greet(): string {
      return this.greeting;
    }
  }

  @Module({})
  class GreeterModule {
    static forRoot(options: { greeting: string }): DynamicModule {
      return dynamicModule({
        module: GreeterModule,
        providers: [provideValue(GREETING, options.greeting), GreeterService],
        exports: [GreeterService],
      });
    }

    static forRootAsync(options: { greeting: string }): Promise<DynamicModule> {
      return Promise.resolve(GreeterModule.forRoot(options));
    }
  }

  // The shape a generated module writes: `defineModule` replaying a `forRoot()`
  // call verbatim. Its static type is a descriptor with unlowered imports, and
  // it is what the descriptor artifact carries.
  const descriptorWithRegistration: ModuleDefinitionWithUnloweredImports = defineModule({
    id: "GreeterApp",
    imports: [GreeterModule.forRoot({ greeting: "hello" })],
  });
  const artifactWithRegistration: AponiaModuleDescriptorArtifact = Object.freeze({
    framework: "test",
    elysia: null,
    modules: Object.freeze({ GreeterApp: descriptorWithRegistration }),
  });

  test("lowers a replayed registration into the descriptor the graph compiles", () => {
    const compiled = compileRootModule(descriptorWithRegistration);
    const imported = loweredDefinition(compiled.imports[0]);

    expect(imported.id).toBe("GreeterModule");
    expect(imported.providers.map((provider) => provider.provide)).toContain(GREETING);
    expect(imported.providers.map((provider) => provider.provide)).toContain(GreeterService);
    expect(imported.exports).toContain(GreeterService);
    expect(compiled).not.toBe(descriptorWithRegistration);
    expect(artifactWithRegistration.modules.GreeterApp).toBe(descriptorWithRegistration);
  });

  test("lowers a class a descriptor imports, the way the decorated path does", () => {
    const descriptor = defineModule({
      id: "ClassImportApp",
      imports: [GreeterModule],
    });
    const compiled = compileRootModule(descriptor);
    const imported = loweredDefinition(compiled.imports[0]);

    expect(imported.id).toBe("GreeterModule");
    expect(imported.moduleClass).toBe(GreeterModule);
  });

  test("lowers a registration nested inside another descriptor", () => {
    const feature = defineModule({
      id: "FeatureModule",
      imports: [GreeterModule.forRoot({ greeting: "nested" })],
    });
    const root = defineModule({ id: "NestedApp", imports: [feature] });
    const compiled = compileRootModule(root);
    const featureImport = loweredDefinition(compiled.imports[0]);
    const greeterImport = loweredDefinition(featureImport.imports[0]);

    expect(featureImport.id).toBe("FeatureModule");
    expect(greeterImport.id).toBe("GreeterModule");
    expect(greeterImport.providers.map((provider) => provider.provide)).toContain(GREETING);
  });

  test("returns an already lowered descriptor unchanged", () => {
    const lowered = defineModule({
      id: "LoweredApp",
      imports: [defineModule({ id: "LoweredFeature" })],
    });
    expect(compileRootModule(lowered)).toBe(lowered);
  });

  test("passes a lowered diamond through unchanged", () => {
    const shared = defineModule({ id: "Shared" });
    const left = defineModule({ id: "Left", imports: [shared] });
    const right = defineModule({ id: "Right", imports: [shared] });
    const root = defineModule({ id: "DiamondApp", imports: [left, right] });
    expect(compileRootModule(root)).toBe(root);
  });

  test("lowers a shared descriptor with unlowered imports once", () => {
    const shared = defineModule({
      id: "SharedFeature",
      imports: [GreeterModule.forRoot({ greeting: "shared" })],
    });
    const left = defineModule({ id: "Left", imports: [shared] });
    const right = defineModule({ id: "Right", imports: [shared] });
    const root = defineModule({ id: "SharedApp", imports: [left, right] });
    const compiled = compileRootModule(root);
    const leftCompiled = loweredDefinition(compiled.imports[0]);
    const rightCompiled = loweredDefinition(compiled.imports[1]);
    const leftShared = loweredDefinition(leftCompiled.imports[0]);
    const rightShared = loweredDefinition(rightCompiled.imports[0]);

    expect(leftShared).toBe(rightShared);
    expect(leftShared.id).toBe("SharedFeature");
    expect(loweredDefinition(leftShared.imports[0]).id).toBe("GreeterModule");
  });

  test("a fully lowered descriptor is still a ModuleDefinition", () => {
    const lowered: ModuleDefinition = defineModule({
      id: "LoweredApp",
      imports: [defineModule({ id: "LoweredFeature" })],
    });
    expect(compileRootModule(lowered).id).toBe("LoweredApp");
  });

  test("refuses a descriptor import cycle that runs through a registration", () => {
    // A `defineModule` result is frozen, so a cycle cannot be written with it:
    // the cyclic descriptor is built by hand instead, with the same shape.
    class PlainModule {}
    // The imports stay in a mutable array until the cycle is closed: the
    // descriptor itself is frozen by `defineModule`, so it is built by hand.
    const cyclicImports: ModuleImport[] = [];
    const cyclic = {
      id: "CyclicApp",
      imports: cyclicImports,
      controllers: [],
      providers: [],
      exports: [],
    } as unknown as ModuleDefinitionWithUnloweredImports;
    const registration = dynamicModule({ module: PlainModule, imports: [cyclic] });
    cyclicImports.push(registration);

    try {
      compileRootModule(cyclic);
      throw new Error("Expected the descriptor import cycle to be refused.");
    } catch (error) {
      expect(error).toBeInstanceOf(AponiaError);
      expect((error as AponiaError).code).toBe("MODULE_CYCLE");
    }
  });

  test("refuses a descriptor import cycle through the asynchronous compiler", async () => {
    // The same hand-built cycle as the synchronous case, reached through the
    // resolver first: resolving it twice must not recurse until the stack
    // gives out, and the synchronous lowering still refuses it afterwards.
    class PlainModule {}
    const cyclicImports: ModuleImport[] = [];
    const cyclic = {
      id: "AsyncCyclicApp",
      imports: cyclicImports,
      controllers: [],
      providers: [],
      exports: [],
    } as unknown as ModuleDefinitionWithUnloweredImports;
    const registration = dynamicModule({ module: PlainModule, imports: [cyclic] });
    cyclicImports.push(registration);

    try {
      await compileRootModuleAsync(cyclic);
      throw new Error("Expected the descriptor import cycle to be refused.");
    } catch (error) {
      expect(error).toBeInstanceOf(AponiaError);
      expect((error as AponiaError).code).toBe("MODULE_CYCLE");
    }
  });

  test("awaits a promised registration a descriptor imports", async () => {
    const descriptor = defineModule({
      id: "AsyncApp",
      imports: [GreeterModule.forRootAsync({ greeting: "later" })],
    });
    const compiled = await compileRootModuleAsync(descriptor);
    const imported = loweredDefinition(compiled.imports[0]);

    expect(imported.id).toBe("GreeterModule");
    expect(imported.providers.map((provider) => provider.provide)).toContain(GREETING);
  });

  test("refuses a promised registration to the synchronous compiler", () => {
    const descriptor = defineModule({
      id: "AsyncApp",
      imports: [GreeterModule.forRootAsync({ greeting: "later" })],
    });

    try {
      compileRootModule(descriptor);
      throw new Error("Expected the promised registration to be refused.");
    } catch (error) {
      expect(error).toBeInstanceOf(AponiaError);
      expect((error as AponiaError).code).toBe("INVALID_MODULE");
    }
  });
});

describe("compileRootModule without a platform compiler", () => {
  test("lowers a decorated controller into a neutral descriptor", () => {
    const compiled = compileRootModule(AppModule);
    const [controller] = compiled.controllers;

    expect(controller?.kind).toBe(HttpControllerKind);
    expect(controller?.token).toBe(GreetingController);
    expect(controller?.inject).toEqual([GreetingService]);
    expect(Object.keys(controller ?? {})).not.toContain("compiledRoutes");
  });

  test("refuses a controller the decorator never marked", () => {
    class Undecorated {}
    @Module({ controllers: [Undecorated as never] })
    class BrokenModule {}

    try {
      compileRootModule(BrokenModule);
      throw new Error("Expected the controller to be refused.");
    } catch (error) {
      expect(error).toBeInstanceOf(AponiaError);
      expect((error as AponiaError).code).toBe("INVALID_CONTROLLER");
    }
  });

  test("asks the platform to check routes on a lowered graph, never on precompiled data", () => {
    const checked: ModuleDefinition[] = [];
    compileRootModule(AppModule, { assertRoutes: (root) => checked.push(root) });
    expect(checked).toHaveLength(1);

    const precompiled = Object.freeze({
      [Symbol.for("aponia.compiled.descriptors")]: Object.freeze({ controllers: [] }),
    });
    const skipped: ModuleDefinition[] = [];
    compileRootModule(precompiled as never, { assertRoutes: (root) => skipped.push(root) });
    expect(skipped).toHaveLength(0);
  });
});
