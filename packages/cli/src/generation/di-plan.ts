import {
  buildDynamicModuleDiPlan,
  type DynamicModuleDiPlan,
  type DynamicModuleDiPlanImport,
  type DynamicModuleRegistrationPlanInput,
} from "@aponiajs/compiler";
import type {
  AnalyzedDynamicModuleBinding,
  AnalyzedDynamicModuleRegistration,
} from "../interfaces/dynamic-module-descriptor.interface.ts";

/**
 * Builds DI plans from the dynamic module registrations `aponia build`
 * analyzed.
 *
 * The adapter is the one place the CLI's descriptor types meet the
 * compiler's plan builder: it converts an `AnalyzedDynamicModuleRegistration`
 * to the compiler-owned input (inject tokens by their `expression`, imports
 * by their exact texts) and hands it to `buildDynamicModuleDiPlan`, so the
 * builder never imports the CLI's analysis types and the two stay in step
 * through this adapter, not through a shared import.
 *
 * Only a recordable registration plans: a declined registration has no plan,
 * and the descriptor emitter already reports its decline code, so the
 * adapter skips it rather than reporting the same decline twice. An async
 * `imports` entry that is a registration call lowers through the bindings
 * the project recorded — the entry's text must match a binding's
 * registration source exactly — and a bare identifier lowers to that module
 * class. An entry that matches no binding has no plan: the registration
 * keeps its verbatim replay (the runtime lowers it normally), and the plan
 * simply does not cover it. That is the boundary of this track: an inline
 * registration call inside async `imports`, bound to no `const`, is not
 * lowered to a plan.
 *
 * A plan replays source text verbatim, including any secret literal present
 * in `forRoot` options. Never put real secrets in `forRoot` options, and
 * never write a plan — or the option text inside it — to a log, a
 * diagnostic, or any other surface. This adapter logs nothing.
 *
 * @param bindings - The `const` bindings the analysis recorded, across all source files.
 * @returns The frozen plans, in binding order.
 */
export function buildDiPlans(
  bindings: readonly AnalyzedDynamicModuleBinding[],
): readonly DynamicModuleDiPlan[] {
  const bySource = new Map<string, AnalyzedDynamicModuleRegistration>();
  for (const binding of bindings) {
    if (binding.registration.declineCode === undefined) {
      bySource.set(binding.registration.source, binding.registration);
    }
  }
  const plans: DynamicModuleDiPlan[] = [];
  for (const binding of bindings) {
    const plan = buildDiPlanForRegistration(binding.registration, (entry) =>
      resolveRegistrationImport(entry, bySource, new Set<string>()),
    );
    if (plan !== undefined) {
      plans.push(plan);
    }
  }
  return Object.freeze(plans);
}

/**
 * Builds the DI plan for one registration, or `undefined` when it has none.
 *
 * A declined registration has no plan. A recordable registration whose
 * async import no resolver can lower has no plan either: emitting a module
 * that resolves against a module the generated code cannot name would boot a
 * different graph than the one the application declared.
 */
export function buildDiPlanForRegistration(
  registration: AnalyzedDynamicModuleRegistration,
  resolveImport?: (entry: string) => DynamicModuleDiPlanImport | undefined,
): DynamicModuleDiPlan | undefined {
  if (registration.declineCode !== undefined) {
    return undefined;
  }
  const result = buildDynamicModuleDiPlan(toPlanInput(registration), resolveImport);
  return result.plan;
}

/** Converts a descriptor registration to the compiler-owned plan input. */
function toPlanInput(
  registration: AnalyzedDynamicModuleRegistration,
): DynamicModuleRegistrationPlanInput {
  return {
    moduleClass: registration.moduleClass,
    method: registration.method,
    kind: registration.kind,
    source: registration.source,
    sync:
      registration.sync === undefined
        ? undefined
        : { form: registration.sync.form, options: registration.sync.options },
    async:
      registration.async === undefined
        ? undefined
        : {
            arm: registration.async.arm,
            factory: registration.async.factory,
            factoryClass: registration.async.factoryClass,
            existing: registration.async.existing,
            inject: registration.async.inject.map((token) => token.expression),
            imports: [...registration.async.imports],
          },
  };
}

/**
 * Lowers one registration-call `imports` entry through the recorded
 * bindings.
 *
 * The entry's text must match a binding's registration source exactly: a
 * binding is the only recorded form a generated module can name. The
 * visiting set stops a cycle among bindings — two registrations that import
 * each other — from recursing forever; a cycle has no plan.
 */
function resolveRegistrationImport(
  entry: string,
  bySource: ReadonlyMap<string, AnalyzedDynamicModuleRegistration>,
  visiting: ReadonlySet<string>,
): DynamicModuleDiPlanImport | undefined {
  const registration = bySource.get(entry);
  if (registration === undefined || visiting.has(entry)) {
    return undefined;
  }
  const nextVisiting = new Set(visiting);
  nextVisiting.add(entry);
  const plan = buildDiPlanForRegistration(registration, (nested) =>
    resolveRegistrationImport(nested, bySource, nextVisiting),
  );
  if (plan === undefined) {
    return undefined;
  }
  return Object.freeze({ kind: "registration", source: entry, plan } as const);
}
