import { describe, expect, test } from "bun:test";
import { buildDynamicModuleDiPlan, dynamicModuleFactoryMethod } from "./dynamic-module-di-plan.ts";
import type { DynamicModuleRegistrationPlanInput } from "../interfaces/dynamic-module-di-plan.interface.ts";

function syncLiteral(): DynamicModuleRegistrationPlanInput {
  return {
    moduleClass: "CacheModule",
    method: "forRoot",
    kind: "sync",
    source: "CacheModule.forRoot({ ttlMs: 60000 })",
    sync: { form: "literal", options: "{ ttlMs: 60000 }" },
    async: undefined,
  };
}

function asyncUseFactory(): DynamicModuleRegistrationPlanInput {
  return {
    moduleClass: "CacheModule",
    method: "forRootAsync",
    kind: "async",
    source:
      "CacheModule.forRootAsync({ imports: [ConfigModule], useFactory: (config) => ({ ttlMs: config.ttlMs }), inject: [ConfigService] })",
    sync: undefined,
    async: {
      arm: "useFactory",
      factory: "(config) => ({ ttlMs: config.ttlMs })",
      factoryClass: undefined,
      existing: undefined,
      inject: ["ConfigService"],
      imports: ["ConfigModule"],
    },
  };
}

describe("buildDynamicModuleDiPlan", () => {
  test("plans a sync literal as a value provider over the module options token", () => {
    const result = buildDynamicModuleDiPlan(syncLiteral());

    expect(result.plan).toEqual({
      moduleClass: "CacheModule",
      method: "forRoot",
      kind: "sync",
      source: "CacheModule.forRoot({ ttlMs: 60000 })",
      providers: [
        {
          kind: "value",
          provide: "MODULE_OPTIONS_TOKEN",
          expression: "provideValue(MODULE_OPTIONS_TOKEN, { ttlMs: 60000 })",
        },
      ],
      imports: [],
    });
    expect(result.reason).toBeUndefined();
  });

  test("plans a sync empty registration with no providers", () => {
    const result = buildDynamicModuleDiPlan({
      moduleClass: "EventsModule",
      method: "forRoot",
      kind: "sync",
      source: "EventsModule.forRoot()",
      sync: { form: "empty", options: undefined },
      async: undefined,
    });

    expect(result.plan?.providers).toEqual([]);
    expect(result.plan?.imports).toEqual([]);
  });

  test("plans a forFeature factory function as a factory provider with no inject", () => {
    const result = buildDynamicModuleDiPlan({
      moduleClass: "DatabaseModule",
      method: "forFeature",
      kind: "sync",
      source: "DatabaseModule.forFeature((config) => config.users)",
      sync: { form: "function", options: "(config) => config.users" },
      async: undefined,
    });

    expect(result.plan?.providers).toEqual([
      {
        kind: "factory",
        provide: "MODULE_OPTIONS_TOKEN",
        factory: "(config) => config.users",
        inject: [],
      },
    ]);
  });

  test("plans an async useFactory over its inject tokens with lowered module imports", () => {
    const result = buildDynamicModuleDiPlan(asyncUseFactory());

    expect(result.plan?.providers).toEqual([
      {
        kind: "factory",
        provide: "MODULE_OPTIONS_TOKEN",
        factory: "(config) => ({ ttlMs: config.ttlMs })",
        inject: ["ConfigService"],
      },
    ]);
    expect(result.plan?.imports).toEqual([{ kind: "module", moduleClass: "ConfigModule" }]);
  });

  test("plans an async useFactory whose factory returns a Promise as the same factory provider", () => {
    const result = buildDynamicModuleDiPlan({
      ...asyncUseFactory(),
      async: {
        arm: "useFactory",
        factory: "async (config) => ({ ttlMs: await config.ttlMs() })",
        factoryClass: undefined,
        existing: undefined,
        inject: ["ConfigService"],
        imports: [],
      },
    });

    expect(result.plan?.providers).toEqual([
      {
        kind: "factory",
        provide: "MODULE_OPTIONS_TOKEN",
        factory: "async (config) => ({ ttlMs: await config.ttlMs() })",
        inject: ["ConfigService"],
      },
    ]);
  });

  test("plans an async useClass as an options provider over the factory class plus a class provider", () => {
    const result = buildDynamicModuleDiPlan({
      moduleClass: "CacheModule",
      method: "forRootAsync",
      kind: "async",
      source: "CacheModule.forRootAsync({ useClass: CacheOptionsFactory })",
      sync: undefined,
      async: {
        arm: "useClass",
        factory: undefined,
        factoryClass: "CacheOptionsFactory",
        existing: undefined,
        inject: [],
        imports: [],
      },
    });

    expect(result.plan?.providers).toEqual([
      {
        kind: "factory",
        provide: "MODULE_OPTIONS_TOKEN",
        factory: `(factory) => factory.${dynamicModuleFactoryMethod}()`,
        inject: ["CacheOptionsFactory"],
      },
      {
        kind: "class",
        provide: "CacheOptionsFactory",
        expression: "provideClass(CacheOptionsFactory)",
      },
    ]);
  });

  test("plans an async useExisting as an options provider over the existing provider with no second instance", () => {
    const result = buildDynamicModuleDiPlan({
      moduleClass: "CacheModule",
      method: "forRootAsync",
      kind: "async",
      source: "CacheModule.forRootAsync({ useExisting: ExistingOptionsFactory })",
      sync: undefined,
      async: {
        arm: "useExisting",
        factory: undefined,
        factoryClass: undefined,
        existing: "ExistingOptionsFactory",
        inject: [],
        imports: [],
      },
    });

    expect(result.plan?.providers).toEqual([
      {
        kind: "factory",
        provide: "MODULE_OPTIONS_TOKEN",
        factory: `(existing) => existing.${dynamicModuleFactoryMethod}()`,
        inject: ["ExistingOptionsFactory"],
      },
    ]);
  });

  test("lowers a registration-call import through the resolver, recursively", () => {
    const nested = syncLiteral();
    const result = buildDynamicModuleDiPlan(
      {
        ...asyncUseFactory(),
        async: {
          arm: "useFactory",
          factory: "(cache) => ({ ttlMs: 1000 })",
          factoryClass: undefined,
          existing: undefined,
          inject: ["CacheService"],
          imports: ["CacheModule.forRoot({ ttlMs: 60000 })"],
        },
      },
      (entry) => {
        if (entry !== nested.source) {
          return undefined;
        }
        const nestedResult = buildDynamicModuleDiPlan(nested);
        return nestedResult.plan === undefined
          ? undefined
          : Object.freeze({
              kind: "registration",
              source: entry,
              plan: nestedResult.plan,
            } as const);
      },
    );

    const nestedPlan = buildDynamicModuleDiPlan(nested).plan;
    expect(nestedPlan).toBeDefined();
    expect(result.plan?.imports).toEqual([
      { kind: "registration", source: nested.source, plan: nestedPlan! },
    ]);
  });

  test("declines a registration whose async import no resolver can lower, rather than dropping it", () => {
    const result = buildDynamicModuleDiPlan({
      ...asyncUseFactory(),
      async: {
        arm: "useFactory",
        factory: "(cache) => ({})",
        factoryClass: undefined,
        existing: undefined,
        inject: [],
        imports: ["CacheModule.forRoot({ ttlMs: 60000 })"],
      },
    });

    expect(result.plan).toBeUndefined();
    expect(result.reason).toContain("cannot lower");
  });

  test("declines a useFactory with no factory and a useClass with no factory class", () => {
    const noFactory = buildDynamicModuleDiPlan({
      ...asyncUseFactory(),
      async: { ...asyncUseFactory().async!, factory: undefined },
    });
    expect(noFactory.plan).toBeUndefined();
    expect(noFactory.reason).toContain("no factory");

    const noClass = buildDynamicModuleDiPlan({
      moduleClass: "CacheModule",
      method: "forRootAsync",
      kind: "async",
      source: "CacheModule.forRootAsync({ useClass: undefined })",
      sync: undefined,
      async: {
        arm: "useClass",
        factory: undefined,
        factoryClass: undefined,
        existing: undefined,
        inject: [],
        imports: [],
      },
    });
    expect(noClass.plan).toBeUndefined();
    expect(noClass.reason).toContain("no factory class");
  });

  test("declines a registration that states more than one async arm", () => {
    const result = buildDynamicModuleDiPlan({
      ...asyncUseFactory(),
      async: { ...asyncUseFactory().async!, existing: "ExistingOptionsFactory" },
    });

    expect(result.plan).toBeUndefined();
    expect(result.reason).toContain("more than one async arm");
  });

  test("declines a sync form with no options text and the remaining multi-arm combinations", () => {
    const noOptions = buildDynamicModuleDiPlan({
      ...syncLiteral(),
      sync: { form: "literal", options: undefined },
    });
    expect(noOptions.plan).toBeUndefined();
    expect(noOptions.reason).toContain("no options text");

    const useClassWithFactory = buildDynamicModuleDiPlan({
      moduleClass: "CacheModule",
      method: "forRootAsync",
      kind: "async",
      source: "CacheModule.forRootAsync({ useClass: CacheOptionsFactory })",
      sync: undefined,
      async: {
        arm: "useClass",
        factory: "(config) => ({})",
        factoryClass: "CacheOptionsFactory",
        existing: undefined,
        inject: [],
        imports: [],
      },
    });
    expect(useClassWithFactory.plan).toBeUndefined();
    expect(useClassWithFactory.reason).toContain("more than one async arm");

    const useExistingWithoutProvider = buildDynamicModuleDiPlan({
      moduleClass: "CacheModule",
      method: "forRootAsync",
      kind: "async",
      source: "CacheModule.forRootAsync({ useExisting: undefined })",
      sync: undefined,
      async: {
        arm: "useExisting",
        factory: undefined,
        factoryClass: undefined,
        existing: undefined,
        inject: [],
        imports: [],
      },
    });
    expect(useExistingWithoutProvider.plan).toBeUndefined();
    expect(useExistingWithoutProvider.reason).toContain("useExisting with no provider");

    const useExistingWithClass = buildDynamicModuleDiPlan({
      moduleClass: "CacheModule",
      method: "forRootAsync",
      kind: "async",
      source: "CacheModule.forRootAsync({ useExisting: ExistingOptionsFactory })",
      sync: undefined,
      async: {
        arm: "useExisting",
        factory: undefined,
        factoryClass: "CacheOptionsFactory",
        existing: "ExistingOptionsFactory",
        inject: [],
        imports: [],
      },
    });
    expect(useExistingWithClass.plan).toBeUndefined();
    expect(useExistingWithClass.reason).toContain("more than one async arm");
  });

  test("declines a sync registration with no sync plan and an async registration with no async plan", () => {
    const noSync = buildDynamicModuleDiPlan({ ...syncLiteral(), sync: undefined });
    expect(noSync.plan).toBeUndefined();

    const noAsync = buildDynamicModuleDiPlan({ ...asyncUseFactory(), async: undefined });
    expect(noAsync.plan).toBeUndefined();
  });

  test("freezes the plan, its providers, and its imports", () => {
    const result = buildDynamicModuleDiPlan(asyncUseFactory());

    expect(Object.isFrozen(result.plan)).toBe(true);
    expect(Object.isFrozen(result.plan?.providers)).toBe(true);
    expect(Object.isFrozen(result.plan?.providers[0])).toBe(true);
    expect(Object.isFrozen(result.plan?.imports)).toBe(true);
  });
});
