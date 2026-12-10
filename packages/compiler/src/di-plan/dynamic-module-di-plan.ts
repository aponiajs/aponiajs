import type {
  DynamicModuleDiPlan,
  DynamicModuleDiPlanImport,
  DynamicModuleDiPlanProvider,
  DynamicModuleDiPlanResult,
  DynamicModuleImportResolver,
  DynamicModuleRegistrationPlanInput,
} from "../interfaces/dynamic-module-di-plan.interface.ts";

/**
 * The factory method a `useClass` / `useExisting` factory implements, unless
 * the module states another. This is the default `moduleOptionsProviders` in
 * `@aponiajs/common` reads with, so a plan that states it states the same
 * default the runtime applies.
 */
export const dynamicModuleFactoryMethod = "create";

/**
 * Builds the dependency-injection plan for one dynamic module registration.
 *
 * The input is the descriptor contract's registration read as plain data
 * (see `DynamicModuleRegistrationPlanInput`): the CLI adapts its analysis to
 * it, so this builder never re-parses source. A registration the input
 * declines — exactly one of `factory` / `factoryClass` / `existing` set for
 * its arm, `inject` only for `useFactory` — has no plan: the result carries
 * the reason instead of a plan, and the caller declines the module rather
 * than guessing.
 *
 * The async `imports` are lowered, not replayed: a bare identifier becomes a
 * module import, and a registration call becomes that registration's own plan
 * through `resolveImport`. An entry the resolver cannot lower has no plan
 * either, for the same reason: emitting a module that resolves against a
 * module the generated code cannot name would boot a different graph than
 * the one the application declared.
 *
 * The plan replays source text verbatim, including any secret literal present
 * in `forRoot` options. Never put real secrets in `forRoot` options, and
 * never write a plan — or the option text inside it — to a log, a
 * diagnostic, or any other surface. This builder logs nothing.
 *
 * @param input - The registration, as plain data.
 * @param resolveImport - Lowers a registration-call `imports` entry, or `undefined` when the entry names no plannable registration.
 * @returns The frozen plan, or the reason no plan can be built.
 */
export function buildDynamicModuleDiPlan(
  input: DynamicModuleRegistrationPlanInput,
  resolveImport?: DynamicModuleImportResolver,
): DynamicModuleDiPlanResult {
  if (input.kind === "sync") {
    return buildSyncPlan(input);
  }
  return buildAsyncPlan(input, resolveImport);
}

function buildSyncPlan(input: DynamicModuleRegistrationPlanInput): DynamicModuleDiPlanResult {
  const sync = input.sync;
  if (sync === undefined) {
    return decline(`Registration "${input.source}" states no synchronous options.`);
  }
  if (sync.form === "empty") {
    return plan(input, Object.freeze([]), Object.freeze([]));
  }
  if (sync.options === undefined) {
    return decline(
      `Registration "${input.source}" states a ${sync.form} form with no options text.`,
    );
  }
  if (sync.form === "literal") {
    return plan(
      input,
      Object.freeze([
        Object.freeze({
          kind: "value",
          provide: "MODULE_OPTIONS_TOKEN",
          expression: `provideValue(MODULE_OPTIONS_TOKEN, ${sync.options})`,
        } as const),
      ]),
      Object.freeze([]),
    );
  }
  return plan(
    input,
    Object.freeze([
      Object.freeze({
        kind: "factory",
        provide: "MODULE_OPTIONS_TOKEN",
        factory: sync.options,
        inject: Object.freeze([]),
      } as const),
    ]),
    Object.freeze([]),
  );
}

function buildAsyncPlan(
  input: DynamicModuleRegistrationPlanInput,
  resolveImport: DynamicModuleImportResolver | undefined,
): DynamicModuleDiPlanResult {
  const async_ = input.async;
  if (async_ === undefined) {
    return decline(`Registration "${input.source}" states no asynchronous options.`);
  }
  const imports = lowerImports(input, async_.imports, resolveImport);
  if (imports === undefined) {
    return decline(
      `Registration "${input.source}" imports a module the generated code cannot lower.`,
    );
  }
  if (async_.arm === "useFactory") {
    if (async_.factory === undefined) {
      return decline(`Registration "${input.source}" states useFactory with no factory.`);
    }
    if (async_.factoryClass !== undefined || async_.existing !== undefined) {
      return decline(
        `Registration "${input.source}" states more than one async arm; exactly one of useFactory, useClass, and useExisting may be set.`,
      );
    }
    return plan(
      input,
      Object.freeze([
        Object.freeze({
          kind: "factory",
          provide: "MODULE_OPTIONS_TOKEN",
          factory: async_.factory,
          inject: Object.freeze([...async_.inject]),
        } as const),
      ]),
      imports,
    );
  }
  if (async_.arm === "useClass") {
    if (async_.factoryClass === undefined) {
      return decline(`Registration "${input.source}" states useClass with no factory class.`);
    }
    if (async_.factory !== undefined || async_.existing !== undefined) {
      return decline(
        `Registration "${input.source}" states more than one async arm; exactly one of useFactory, useClass, and useExisting may be set.`,
      );
    }
    return plan(input, useClassProviders(async_.factoryClass), imports);
  }
  if (async_.existing === undefined) {
    return decline(`Registration "${input.source}" states useExisting with no provider.`);
  }
  if (async_.factory !== undefined || async_.factoryClass !== undefined) {
    return decline(
      `Registration "${input.source}" states more than one async arm; exactly one of useFactory, useClass, and useExisting may be set.`,
    );
  }
  return plan(input, useExistingProviders(async_.existing), imports);
}

/**
 * The providers a `useClass` registration contributes, in the order
 * `moduleOptionsProviders` contributes them: the options provider first,
 * asking the factory through `create`, then the class provider the container
 * constructs.
 */
function useClassProviders(factoryClass: string): readonly DynamicModuleDiPlanProvider[] {
  return Object.freeze([
    Object.freeze({
      kind: "factory",
      provide: "MODULE_OPTIONS_TOKEN",
      factory: `(factory) => factory.${dynamicModuleFactoryMethod}()`,
      inject: Object.freeze([factoryClass]),
    } as const),
    Object.freeze({
      kind: "class",
      provide: factoryClass,
      expression: `provideClass(${factoryClass})`,
    } as const),
  ]);
}

/**
 * The provider a `useExisting` registration contributes: the options
 * provider asks the existing provider through `create`, and registers no
 * second instance.
 */
function useExistingProviders(existing: string): readonly DynamicModuleDiPlanProvider[] {
  return Object.freeze([
    Object.freeze({
      kind: "factory",
      provide: "MODULE_OPTIONS_TOKEN",
      factory: `(existing) => existing.${dynamicModuleFactoryMethod}()`,
      inject: Object.freeze([existing]),
    } as const),
  ]);
}

/**
 * Lowers the async `imports` entries, in declaration order.
 *
 * A bare identifier is the module class itself. Anything else is a
 * registration call, which only the caller can lower: it is the one that
 * knows which registrations the project recorded. An entry the caller cannot
 * lower declines the whole plan rather than being dropped, because a module
 * that resolves against a module the generated code cannot name would boot a
 * different graph than the one the application declared.
 */
function lowerImports(
  input: DynamicModuleRegistrationPlanInput,
  entries: readonly string[],
  resolveImport: DynamicModuleImportResolver | undefined,
): readonly DynamicModuleDiPlanImport[] | undefined {
  const lowered: DynamicModuleDiPlanImport[] = [];
  for (const entry of entries) {
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(entry)) {
      lowered.push(Object.freeze({ kind: "module", moduleClass: entry } as const));
      continue;
    }
    const resolved = resolveImport?.(entry);
    if (resolved === undefined) {
      return undefined;
    }
    lowered.push(resolved);
  }
  return Object.freeze(lowered);
}

function plan(
  input: DynamicModuleRegistrationPlanInput,
  providers: readonly DynamicModuleDiPlanProvider[],
  imports: readonly DynamicModuleDiPlanImport[],
): DynamicModuleDiPlanResult {
  return Object.freeze({
    plan: Object.freeze({
      moduleClass: input.moduleClass,
      method: input.method,
      kind: input.kind,
      source: input.source,
      providers,
      imports,
    } satisfies DynamicModuleDiPlan),
    reason: undefined,
  });
}

function decline(reason: string): DynamicModuleDiPlanResult {
  return Object.freeze({ plan: undefined, reason });
}
