import { describe, expect, test } from "bun:test";
import { buildDiPlanForRegistration, buildDiPlans } from "./di-plan.ts";
import type {
  AnalyzedDynamicModuleBinding,
  AnalyzedDynamicModuleRegistration,
} from "../interfaces/dynamic-module-descriptor.interface.ts";

function syncRegistration(
  source = "CacheModule.forRoot({ ttlMs: 60000 })",
): AnalyzedDynamicModuleRegistration {
  return Object.freeze({
    moduleClass: "CacheModule",
    method: "forRoot",
    kind: "sync",
    source,
    sync: Object.freeze({ form: "literal", options: "{ ttlMs: 60000 }" }),
    async: undefined,
    declineCode: undefined,
    declineReason: undefined,
  });
}

function asyncUseFactoryRegistration(): AnalyzedDynamicModuleRegistration {
  return Object.freeze({
    moduleClass: "CacheModule",
    method: "forRootAsync",
    kind: "async",
    source:
      "CacheModule.forRootAsync({ imports: [ConfigModule], useFactory: (config) => ({ ttlMs: config.ttlMs }), inject: [ConfigService] })",
    sync: undefined,
    async: Object.freeze({
      arm: "useFactory",
      factory: "(config) => ({ ttlMs: config.ttlMs })",
      factoryClass: undefined,
      existing: undefined,
      inject: Object.freeze([{ expression: "ConfigService", kind: "reference" as const }]),
      imports: Object.freeze(["ConfigModule"]),
      options:
        "{ imports: [ConfigModule], useFactory: (config) => ({ ttlMs: config.ttlMs }), inject: [ConfigService] }",
    }),
    declineCode: undefined,
    declineReason: undefined,
  });
}

function binding(
  name: string,
  registration: AnalyzedDynamicModuleRegistration,
): AnalyzedDynamicModuleBinding {
  return Object.freeze({ name, registration });
}

describe("buildDiPlanForRegistration", () => {
  test("plans a sync literal registration as a value provider", () => {
    const plan = buildDiPlanForRegistration(syncRegistration());

    expect(plan?.providers).toEqual([
      {
        kind: "value",
        provide: "MODULE_OPTIONS_TOKEN",
        expression: "provideValue(MODULE_OPTIONS_TOKEN, { ttlMs: 60000 })",
      },
    ]);
    expect(plan?.imports).toEqual([]);
  });

  test("plans an async useFactory registration over its inject tokens", () => {
    const plan = buildDiPlanForRegistration(asyncUseFactoryRegistration());

    expect(plan?.providers).toEqual([
      {
        kind: "factory",
        provide: "MODULE_OPTIONS_TOKEN",
        factory: "(config) => ({ ttlMs: config.ttlMs })",
        inject: ["ConfigService"],
      },
    ]);
    expect(plan?.imports).toEqual([{ kind: "module", moduleClass: "ConfigModule" }]);
  });

  test("plans an async useClass registration with a class provider for the factory", () => {
    const plan = buildDiPlanForRegistration(
      Object.freeze({
        moduleClass: "CacheModule",
        method: "forRootAsync",
        kind: "async",
        source: "CacheModule.forRootAsync({ useClass: CacheOptionsFactory })",
        sync: undefined,
        async: Object.freeze({
          arm: "useClass",
          factory: undefined,
          factoryClass: "CacheOptionsFactory",
          existing: undefined,
          inject: Object.freeze([]),
          imports: Object.freeze([]),
          options: "{ useClass: CacheOptionsFactory }",
        }),
        declineCode: undefined,
        declineReason: undefined,
      }),
    );

    expect(plan?.providers).toEqual([
      {
        kind: "factory",
        provide: "MODULE_OPTIONS_TOKEN",
        factory: "(factory) => factory.create()",
        inject: ["CacheOptionsFactory"],
      },
      {
        kind: "class",
        provide: "CacheOptionsFactory",
        expression: "provideClass(CacheOptionsFactory)",
      },
    ]);
  });

  test("plans an async useExisting registration without a second instance", () => {
    const plan = buildDiPlanForRegistration(
      Object.freeze({
        moduleClass: "CacheModule",
        method: "forRootAsync",
        kind: "async",
        source: "CacheModule.forRootAsync({ useExisting: ExistingOptionsFactory })",
        sync: undefined,
        async: Object.freeze({
          arm: "useExisting",
          factory: undefined,
          factoryClass: undefined,
          existing: "ExistingOptionsFactory",
          inject: Object.freeze([]),
          imports: Object.freeze([]),
          options: "{ useExisting: ExistingOptionsFactory }",
        }),
        declineCode: undefined,
        declineReason: undefined,
      }),
    );

    expect(plan?.providers).toHaveLength(1);
    expect(plan?.providers[0]).toEqual({
      kind: "factory",
      provide: "MODULE_OPTIONS_TOKEN",
      factory: "(existing) => existing.create()",
      inject: ["ExistingOptionsFactory"],
    });
  });

  test("returns no plan for a declined registration", () => {
    const plan = buildDiPlanForRegistration(
      Object.freeze({
        ...syncRegistration(),
        sync: undefined,
        declineCode: "DYNAMIC_OPTIONS_NOT_LITERAL",
        declineReason: "the options are not an object literal",
      }),
    );

    expect(plan).toBeUndefined();
  });

  test("returns no plan when a registration-call import matches no binding", () => {
    const plan = buildDiPlanForRegistration(
      Object.freeze({
        ...asyncUseFactoryRegistration(),
        async: Object.freeze({
          ...asyncUseFactoryRegistration().async!,
          imports: Object.freeze(["CacheModule.forRoot({ ttlMs: 1000 })"]),
        }),
      }),
      () => undefined,
    );

    expect(plan).toBeUndefined();
  });
});

describe("buildDiPlans", () => {
  test("plans every recordable binding in order and skips declined ones", () => {
    const plans = buildDiPlans([
      binding("cacheModule", syncRegistration()),
      binding(
        "badModule",
        Object.freeze({
          ...syncRegistration("CacheModule.forRoot(secret)"),
          sync: undefined,
          declineCode: "DYNAMIC_OPTIONS_NOT_LITERAL",
          declineReason: "the options are not an object literal",
        }),
      ),
      binding("asyncCacheModule", asyncUseFactoryRegistration()),
    ]);

    expect(plans.map((plan) => plan.moduleClass)).toEqual(["CacheModule", "CacheModule"]);
    expect(plans.map((plan) => plan.method)).toEqual(["forRoot", "forRootAsync"]);
    expect(Object.isFrozen(plans)).toBe(true);
  });

  test("lowers a registration-call import through the recorded binding, recursively", () => {
    const nested = syncRegistration();
    const plans = buildDiPlans([
      binding("cacheModule", nested),
      binding(
        "asyncCacheModule",
        Object.freeze({
          ...asyncUseFactoryRegistration(),
          async: Object.freeze({
            ...asyncUseFactoryRegistration().async!,
            imports: Object.freeze(["CacheModule.forRoot({ ttlMs: 60000 })"]),
          }),
        }),
      ),
    ]);

    expect(plans).toHaveLength(2);
    expect(plans[1]?.imports).toEqual([
      { kind: "registration", source: nested.source, plan: plans[0] },
    ]);
  });

  test("returns no plan for a binding cycle among registrations", () => {
    const firstSource =
      "CacheModule.forRootAsync({ imports: [OtherModule.forRootAsync({ imports: [CacheModule.forRootAsync({})], useFactory: (config) => ({}), inject: [ConfigService] })], useFactory: (config) => ({}), inject: [ConfigService] })";
    const secondSource =
      "OtherModule.forRootAsync({ imports: [CacheModule.forRootAsync({ imports: [OtherModule.forRootAsync({})], useFactory: (config) => ({}), inject: [ConfigService] })], useFactory: (config) => ({}), inject: [ConfigService] })";
    const first = Object.freeze({
      ...asyncUseFactoryRegistration(),
      source: firstSource,
      async: Object.freeze({
        ...asyncUseFactoryRegistration().async!,
        imports: Object.freeze([secondSource]),
      }),
    });
    const second = Object.freeze({
      ...asyncUseFactoryRegistration(),
      moduleClass: "OtherModule",
      source: secondSource,
      async: Object.freeze({
        ...asyncUseFactoryRegistration().async!,
        imports: Object.freeze([firstSource]),
      }),
    });
    const plans = buildDiPlans([binding("first", first), binding("second", second)]);

    expect(plans).toEqual([]);
  });
});
