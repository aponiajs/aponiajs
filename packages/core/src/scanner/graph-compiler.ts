import {
  AponiaError,
  diagnosticError,
  getTokenName,
  isApplicationEnhancerToken,
  isForwardRef,
  isOptionalInjection,
  normalizeProviderScope,
  resolveForwardRef,
  type ModuleDefinition,
  type Provider,
  type Token,
} from "@aponiajs/common";
import { getProviderDependencies, providerShapeProblem } from "./dependencies.ts";
import { ModuleGraph } from "./module-graph.ts";
import { validateRouteAuthorization } from "./route-authorization.ts";

/**
 * Compiles the module graph from a root definition, validating eagerly before
 * any instance exists.
 *
 * Identity is `instanceId ?? moduleIdentity ?? id`; cycles, duplicate tokens, unexported
 * exports, and unresolvable dependencies all fail here with their codes.
 *
 * @param root - The root module definition the walk starts from.
 * @returns The compiled graph in post-order.
 * @throws An `AponiaError` with `DUPLICATE_MODULE`, `MODULE_CYCLE`,
 * `INVALID_PROVIDER`, `DUPLICATE_PROVIDER`, `INVALID_EXPORT`,
 * `MISSING_PROVIDER`, `AMBIGUOUS_PROVIDER`, or `UNGUARDED_AUTHORIZATION`.
 *
 * @example
 * ```ts
 * const graph = compileModuleGraph(AppModuleDefinition);
 * ```
 */
export function compileModuleGraph(
  root: ModuleDefinition,
  predefined?: readonly Provider[],
): ModuleGraph {
  const modules: ModuleDefinition[] = [];
  const modulesByIdentity = new Map<string | symbol, ModuleDefinition>();
  const visiting: ModuleDefinition[] = [];
  const visited = new Set<ModuleDefinition>();

  const visit = (module: ModuleDefinition): void => {
    const identity = module.instanceId ?? module.moduleIdentity ?? module.id;
    const registered = modulesByIdentity.get(identity);
    if (registered && registered !== module) {
      throw diagnosticError(
        "DUPLICATE_MODULE",
        {
          code: "APO-E207",
          title: `Module id "${module.id}" belongs to more than one definition.`,
          help: "Give each module definition a distinct id, or reuse the same definition object instead of declaring it twice.",
        },
        { module: module.id },
      );
    }
    modulesByIdentity.set(identity, module);

    const cycleIndex = visiting.indexOf(module);
    if (cycleIndex >= 0) {
      const cycle = [...visiting.slice(cycleIndex), module].map((item) => item.id);
      throw diagnosticError(
        "MODULE_CYCLE",
        {
          code: "APO-E208",
          title: `Module import cycle detected: ${cycle.join(" -> ")}.`,
          help: "Break the import cycle: move the shared provider into a third module both sides import.",
        },
        { cycle },
      );
    }

    if (visited.has(module)) {
      return;
    }

    visiting.push(module);
    for (const rawImport of module.imports) {
      const isForward = isForwardRef(rawImport);
      const imported = resolveForwardRef(rawImport);
      if (isForward && visiting.includes(imported)) {
        continue;
      }
      visit(imported);
    }
    visiting.pop();

    validateOwnProviders(module);
    visited.add(module);
    modules.push(module);
  };

  visit(root);
  const graph = new ModuleGraph(root, modules, predefined);
  validateExports(graph);
  validateDependencies(graph);
  validateControllers(graph);
  validateRouteAuthorization(graph);
  return graph;
}

function validateOwnProviders(module: ModuleDefinition): void {
  const tokens = new Set<Token<unknown>>();

  for (const [index, provider] of module.providers.entries()) {
    // The shape of the entry is checked before any field of it is read. Everything
    // below reads `provide`, and an entry that is not a provider has no field to
    // read: this runs during the graph walk, so the failure would name this
    // compiler rather than the entry that is wrong.
    const problem = providerShapeProblem(provider);

    if (problem !== undefined) {
      throw diagnosticError(
        "INVALID_PROVIDER",
        {
          code: "APO-E214",
          title: `Module "${module.id}" declares providers[${index}], which is not a provider this release can use: ${problem}.`,
          help: "Declare the entry with one of the provider factories (provideValue, provideFactory, provideClass, provideAlias) or remove it.",
        },
        { module: module.id, index, problem },
      );
    }

    if (tokens.has(provider.provide) && !isApplicationEnhancerToken(provider.provide)) {
      throw diagnosticError(
        "DUPLICATE_PROVIDER",
        {
          code: "APO-E209",
          title: `Module "${module.id}" declares token "${getTokenName(provider.provide)}" more than once.`,
          help: "Declare the token once per module, or give each declaration a distinct token.",
        },
        { module: module.id, token: getTokenName(provider.provide) },
      );
    }
    tokens.add(provider.provide);
  }
}

function validateExports(graph: ModuleGraph): void {
  for (const module of graph.modules) {
    for (const token of module.exports) {
      try {
        graph.locate(module, token);
      } catch (error) {
        if (error instanceof AponiaError && error.code === "MISSING_PROVIDER") {
          throw diagnosticError(
            "INVALID_EXPORT",
            {
              code: "APO-E211",
              title: `Module "${module.id}" cannot export missing token "${getTokenName(token)}".`,
              help: "Remove the token from exports, or declare a provider for it in this module.",
            },
            { module: module.id, token: getTokenName(token) },
          );
        }
        throw error;
      }
    }
  }
}

/**
 * Checks every provider dependency resolves, and that a controller declares no
 * lifetime the container cannot honor.
 *
 * A request-scoped dependency is not a failure: the scope bubbles outward, so a
 * provider or controller that reaches one is itself constructed per request.
 * That decision is made while resolving, by
 * {@link ModuleGraph.requiresRequestContext}, rather than by rewriting the
 * frozen descriptors here.
 */
function validateDependencies(graph: ModuleGraph): void {
  for (const module of graph.modules) {
    for (const provider of module.providers) {
      for (const dependency of getProviderDependencies(provider)) {
        const optional = isOptionalInjection(dependency);
        const token = optional ? dependency.token : dependency;
        try {
          graph.locate(module, resolveForwardRef(token));
        } catch (error) {
          if (optional && error instanceof AponiaError && error.code === "MISSING_PROVIDER") {
            continue;
          }
          throw error;
        }
      }
    }
  }
}

function validateControllers(graph: ModuleGraph): void {
  for (const module of graph.modules) {
    const controllerTokens = new Set<Token<unknown>>();
    for (const controller of module.controllers) {
      if (controllerTokens.has(controller.token)) {
        throw diagnosticError(
          "DUPLICATE_PROVIDER",
          {
            code: "APO-E209",
            title: `Module "${module.id}" declares controller "${getTokenName(controller.token)}" more than once.`,
            help: "Declare the controller once per module.",
          },
          { module: module.id, token: getTokenName(controller.token) },
        );
      }
      controllerTokens.add(controller.token);

      if (normalizeProviderScope(controller.scope) === "transient") {
        throw diagnosticError(
          "INVALID_CONTROLLER",
          {
            code: "APO-E212",
            title: `Controller "${getTokenName(controller.token)}" in module "${module.id}" declares a transient scope; a controller is either singleton or request-scoped.`,
            help: "Declare the controller without a scope, or with Scope.REQUEST.",
          },
          {
            module: module.id,
            controller: getTokenName(controller.token),
            scope: normalizeProviderScope(controller.scope),
          },
        );
      }

      for (const dependency of controller.inject) {
        const optional = isOptionalInjection(dependency);
        const token = optional ? dependency.token : dependency;
        try {
          graph.locate(module, resolveForwardRef(token));
        } catch (error) {
          if (optional && error instanceof AponiaError && error.code === "MISSING_PROVIDER") {
            continue;
          }
          throw error;
        }
      }
    }
  }
}
