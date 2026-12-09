import {
  AponiaError,
  diagnosticError,
  getTokenName,
  isOptionalInjection,
  ModuleRef,
  normalizeProviderScope,
  resolveForwardRef,
  type ModuleDefinition,
  type Provider,
  type Token,
} from "@aponiajs/common";
import { getProviderDependencies } from "./dependencies.ts";
import { missingProviderDiagnostic } from "./diagnostic-formatter.ts";
import type { GraphInspection, ProviderLocation } from "../interfaces/graph.interface.ts";

/**
 * The compiled module graph: every module reachable from the root, in
 * post-order, with memoized token resolution.
 *
 * Construct through {@link compileModuleGraph}, which validates before any
 * instance exists.
 */
export class ModuleGraph {
  /** The root the walk started from; `get` resolves against this module. */
  readonly root: ModuleDefinition;
  /** Every reachable module, once each, in post-order. */
  readonly modules: readonly ModuleDefinition[];
  /** Every module declared as global whose exports are available everywhere. */
  readonly globalModules: readonly ModuleDefinition[];

  readonly #moduleSet: ReadonlySet<ModuleDefinition>;
  readonly #providersByModule: ReadonlyMap<
    ModuleDefinition,
    ReadonlyMap<Token<unknown>, readonly Provider[]>
  >;
  readonly #exportsByModule: ReadonlyMap<ModuleDefinition, ReadonlySet<Token<unknown>>>;
  readonly #predefinedProviders: ReadonlyMap<Token<unknown>, Provider>;
  readonly #locationsByModule = new Map<ModuleDefinition, Map<Token<unknown>, ProviderLocation>>();
  readonly #requestRequired = new WeakMap<ModuleDefinition, Map<Provider, boolean>>();
  readonly #distances: ReadonlyMap<ModuleDefinition, number>;

  constructor(
    root: ModuleDefinition,
    modules: readonly ModuleDefinition[],
    predefined?: readonly Provider[],
  ) {
    this.root = root;
    this.modules = Object.freeze([...modules]);
    this.globalModules = Object.freeze(modules.filter((module) => module.global === true));
    this.#moduleSet = new Set(modules);
    this.#providersByModule = new Map(
      modules.map((module) => [module, groupProviders(module.providers)]),
    );
    this.#exportsByModule = new Map(modules.map((module) => [module, new Set(module.exports)]));
    this.#predefinedProviders = new Map(
      (predefined ?? []).map((provider) => [provider.provide, provider]),
    );
    this.#distances = computeDistances(root, modules);
  }

  /**
   * The providers a module declares under one token, in declaration order.
   *
   * A module may declare several `APP_*` providers under one token; the
   * container resolves each record directly, so this is the lookup that keeps
   * every registration rather than the first.
   *
   * @internal
   */
  providersFor(module: ModuleDefinition, token: Token<unknown>): readonly Provider[] {
    return this.#providersByModule.get(module)?.get(token) ?? [];
  }

  /**
   * The modules in lifecycle order: deepest imports and globals first, root last.
   *
   * Nest sorts by distance from the root, so a module that imports another
   * initializes after it. Global modules are attached to every module and run
   * first. Shutdown walks the same list reversed.
   *
   * @internal
   */
  lifecycleModules(): readonly ModuleDefinition[] {
    return Object.freeze(
      [...this.modules].sort(
        (left, right) => (this.#distances.get(right) ?? 0) - (this.#distances.get(left) ?? 0),
      ),
    );
  }

  inspect(): GraphInspection {
    return Object.freeze({
      root: this.root.id,
      modules: Object.freeze(
        this.modules.map((module) =>
          Object.freeze({
            id: module.id,
            ...(module.pluginMetadata === undefined
              ? {}
              : { pluginMetadata: module.pluginMetadata }),
            imports: Object.freeze(module.imports.map((item) => resolveForwardRef(item).id)),
            controllers: Object.freeze(
              module.controllers.map((controller) => getTokenName(controller.token)),
            ),
            providers: Object.freeze(
              module.providers.map((provider) => getTokenName(provider.provide)),
            ),
            exports: Object.freeze(module.exports.map(getTokenName)),
          }),
        ),
      ),
    });
  }

  /**
   * Whether a provider needs an active request context to be constructed.
   *
   * True for a provider that declares `"request"` scope and for one whose
   * dependencies reach such a provider: the scope bubbles outward along the
   * injection chain, as Nest does, so a provider declared as a singleton that
   * depends on request state is instantiated per request instead of being
   * refused.
   *
   * @param module - The module the provider is declared in.
   * @param provider - The provider to inspect.
   * @returns Whether construction requires a request context.
   *
   * @internal
   */
  requiresRequestContext(module: ModuleDefinition, provider: Provider): boolean {
    const cached = this.#requestRequired.get(module)?.get(provider);
    if (cached !== undefined) {
      return cached;
    }

    // Two passes: the first caches only the true answers, so a node reached
    // while its own dependency cycle is being walked cannot memoize a false
    // that a later branch would have corrected. The second pass caches the
    // rest, now that every true answer it could reach is known.
    this.#walkRequestScopes(false);
    this.#walkRequestScopes(true);

    const settled = this.#requestRequired.get(module)?.get(provider);
    if (settled !== undefined) {
      return settled;
    }

    // A predefined provider belongs to no module's provider list, so the walk
    // above never visits it. Resolve it once and memoize: the container asks
    // this question for every resolution, and an unmemoized answer would walk
    // the whole graph again each time.
    return this.#requiresRequest(module, provider, new Set(), true);
  }

  #walkRequestScopes(cacheFalses: boolean): void {
    for (const module of this.modules) {
      for (const provider of module.providers) {
        this.#requiresRequest(module, provider, new Set(), cacheFalses);
      }
    }
  }

  #requiresRequest(
    module: ModuleDefinition,
    provider: Provider,
    visiting: Set<Provider>,
    cacheFalses: boolean,
  ): boolean {
    const cached = this.#requestRequired.get(module)?.get(provider);
    if (cached !== undefined) {
      return cached;
    }

    const remember = (value: boolean): boolean => {
      if (value || cacheFalses) {
        let moduleScopes = this.#requestRequired.get(module);
        if (!moduleScopes) {
          moduleScopes = new Map();
          this.#requestRequired.set(module, moduleScopes);
        }
        moduleScopes.set(provider, value);
      }
      return value;
    };

    if (normalizeProviderScope(provider.scope) === "request") {
      return remember(true);
    }
    if (visiting.has(provider)) {
      return false;
    }

    visiting.add(provider);
    try {
      for (const dependency of getProviderDependencies(provider)) {
        const optional = isOptionalInjection(dependency);
        const token = resolveForwardRef(optional ? dependency.token : dependency);
        if (token === ModuleRef) {
          continue;
        }
        let location: ProviderLocation;
        try {
          location = this.locate(module, token);
        } catch (error) {
          if (optional && error instanceof AponiaError && error.code === "MISSING_PROVIDER") {
            continue;
          }
          throw error;
        }
        if (this.#requiresRequest(location.module, location.provider, visiting, cacheFalses)) {
          return remember(true);
        }
      }
    } finally {
      visiting.delete(provider);
    }

    return remember(false);
  }

  /**
   * Resolves a token to the module and provider that own it.
   *
   * The module's own providers win; imports are consulted only when they
   * export the token. Two importers that resolve to different modules fail
   * with `AMBIGUOUS_PROVIDER`; two that re-export one shared provider agree.
   * Resolutions are memoized per module.
   *
   * @param module - The module to resolve from.
   * @param token - The token to resolve.
   * @returns The frozen location owning the token.
   * @throws An `AponiaError` with `MISSING_PROVIDER` or `AMBIGUOUS_PROVIDER`.
   *
   * @example
   * ```ts
   * const location = graph.locate(module, GREETING);
   * ```
   */
  locate(module: ModuleDefinition, token: Token<unknown>): ProviderLocation {
    if (!this.#moduleSet.has(module)) {
      throw diagnosticError(
        "MISSING_PROVIDER",
        {
          code: "APO-E201",
          title: `Module "${module.id}" is not part of the compiled graph.`,
          help: `Ensure module "${module.id}" is imported by the root module.`,
        },
        {
          module: module.id,
          token: getTokenName(token),
          hints: Object.freeze([`Ensure module "${module.id}" is imported by the root module.`]),
        },
      );
    }

    const cached = this.#locationsByModule.get(module)?.get(token);
    if (cached) {
      return cached;
    }

    const location = this.#locate(module, token, new Set());
    this.#cacheLocation(module, token, location);
    return location;
  }

  #locate(
    module: ModuleDefinition,
    token: Token<unknown>,
    visited: Set<ModuleDefinition>,
  ): ProviderLocation {
    const cached = this.#locationsByModule.get(module)?.get(token);
    if (cached) {
      return cached;
    }

    const own = this.#providersByModule.get(module)?.get(token)?.[0];
    if (own) {
      const location = Object.freeze({ module, provider: own });
      this.#cacheLocation(module, token, location);
      return location;
    }

    if (visited.has(module)) {
      throw this.#missingProvider(module, token);
    }
    visited.add(module);

    try {
      const candidates = new Map<ModuleDefinition, ProviderLocation>();
      for (const rawImport of module.imports) {
        const imported = resolveForwardRef(rawImport);
        if (!this.#exportsByModule.get(imported)?.has(token)) {
          continue;
        }

        const location = this.#locate(imported, token, visited);
        candidates.set(location.module, location);
      }

      if (candidates.size === 0) {
        const globalCandidates = new Map<ModuleDefinition, ProviderLocation>();
        for (const globalMod of this.globalModules) {
          if (globalMod === module) {
            continue;
          }
          if (this.#exportsByModule.get(globalMod)?.has(token)) {
            const location = this.#locate(globalMod, token, visited);
            globalCandidates.set(location.module, location);
          }
        }

        if (globalCandidates.size === 1) {
          const location = globalCandidates.values().next().value;
          if (location) {
            this.#cacheLocation(module, token, location);
            return location;
          }
        }

        if (globalCandidates.size > 1) {
          throw diagnosticError(
            "AMBIGUOUS_PROVIDER",
            {
              code: "APO-E202",
              title: `Token "${getTokenName(token)}" is exported by multiple global modules: ${[...globalCandidates.values()].map((item) => item.module.id).join(", ")}.`,
              help: "Export the token from only one global module, or re-export one shared provider from both.",
            },
            {
              module: module.id,
              token: getTokenName(token),
              candidates: [...globalCandidates.values()].map((item) => item.module.id),
            },
          );
        }

        const predefined = this.#predefinedProviders.get(token);
        if (predefined) {
          const location = Object.freeze({ module: this.root, provider: predefined });
          this.#cacheLocation(module, token, location);
          return location;
        }
        throw this.#missingProvider(module, token);
      }

      if (candidates.size > 1) {
        throw diagnosticError(
          "AMBIGUOUS_PROVIDER",
          {
            code: "APO-E202",
            title: `Token "${getTokenName(token)}" is exported by multiple imports of module "${module.id}".`,
            help: "Export the token from only one of the listed modules, or re-export one shared provider from both.",
          },
          {
            module: module.id,
            token: getTokenName(token),
            candidates: [...candidates.values()].map((item) => item.module.id),
          },
        );
      }

      const location = candidates.values().next().value;
      if (!location) {
        throw this.#missingProvider(module, token);
      }

      this.#cacheLocation(module, token, location);
      return location;
    } finally {
      visited.delete(module);
    }
  }

  #cacheLocation(
    module: ModuleDefinition,
    token: Token<unknown>,
    location: ProviderLocation,
  ): void {
    let moduleLocations = this.#locationsByModule.get(module);
    if (!moduleLocations) {
      moduleLocations = new Map();
      this.#locationsByModule.set(module, moduleLocations);
    }
    moduleLocations.set(token, location);
  }

  #missingProvider(module: ModuleDefinition, token: Token<unknown>): AponiaError {
    const tokenDescription = getTokenName(token);
    const hints: string[] = [];

    const declaringModules = this.modules.filter((m) =>
      m.providers.some((p) => p.provide === token),
    );

    if (declaringModules.length === 0) {
      hints.push(
        `No module in the compiled graph declares token "${tokenDescription}". Did you forget to add it to "${module.id}.providers" or import a module providing it?`,
      );
    } else {
      for (const declaring of declaringModules) {
        const isImported = module.imports.some(
          (rawImport) => resolveForwardRef(rawImport) === declaring,
        );
        const isExported = declaring.exports.includes(token);

        if (declaring.global && !isExported) {
          hints.push(
            `Module "${declaring.id}" is marked as global, but does not export "${tokenDescription}". Add "${tokenDescription}" to "${declaring.id}.exports".`,
          );
        } else if (isImported && !isExported) {
          hints.push(
            `Token "${tokenDescription}" is declared in imported module "${declaring.id}", but "${declaring.id}" does not export it. Add "${tokenDescription}" to "${declaring.id}.exports".`,
          );
        } else if (!isImported && isExported) {
          hints.push(
            `Token "${tokenDescription}" is exported by module "${declaring.id}", but "${module.id}" does not import "${declaring.id}". Add "${declaring.id}" to "${module.id}.imports".`,
          );
        } else if (!isImported && !isExported) {
          hints.push(
            `Token "${tokenDescription}" is declared in module "${declaring.id}". Add "${declaring.id}" to "${module.id}.imports" and add "${tokenDescription}" to "${declaring.id}.exports".`,
          );
        }
      }
    }

    const declaring = declaringModules[0];
    const isImported = declaring
      ? module.imports.some((rawImport) => resolveForwardRef(rawImport) === declaring)
      : undefined;
    const isExported = declaring ? declaring.exports.includes(token) : undefined;

    return diagnosticError(
      "MISSING_PROVIDER",
      missingProviderDiagnostic({
        token: tokenDescription,
        requestingModule: module.id,
        declaringModule: declaring?.id,
        isImported,
        isExported,
      }),
      {
        module: module.id,
        token: tokenDescription,
        hints: Object.freeze(hints),
      },
    );
  }
}

/** Groups a module's providers by token, preserving declaration order. */
function groupProviders(
  providers: readonly Provider[],
): ReadonlyMap<Token<unknown>, readonly Provider[]> {
  const grouped = new Map<Token<unknown>, Provider[]>();
  for (const provider of providers) {
    const existing = grouped.get(provider.provide);
    if (existing === undefined) {
      grouped.set(provider.provide, [provider]);
    } else {
      existing.push(provider);
    }
  }
  return grouped;
}

/** The distance a global module is treated as having, so it runs first. */
const globalModuleDistance = Number.MAX_SAFE_INTEGER;

/**
 * The shortest import distance from the root for every compiled module.
 *
 * A global module is attached to every module in Nest, so it runs before the
 * graph it serves; this map states that as the largest distance. The root keeps
 * distance `0` whatever else it declares.
 */
function computeDistances(
  root: ModuleDefinition,
  modules: readonly ModuleDefinition[],
): ReadonlyMap<ModuleDefinition, number> {
  const distances = new Map<ModuleDefinition, number>();
  const queue: ModuleDefinition[] = [root];
  distances.set(root, 0);

  for (let index = 0; index < queue.length; index += 1) {
    const module = queue[index]!;
    const distance = distances.get(module) ?? 0;
    for (const rawImport of module.imports) {
      let imported: ModuleDefinition;
      try {
        imported = resolveForwardRef(rawImport);
      } catch {
        continue;
      }
      if (distances.has(imported)) {
        continue;
      }
      distances.set(imported, distance + 1);
      queue.push(imported);
    }
  }

  for (const module of modules) {
    if (module !== root && module.global === true) {
      distances.set(module, globalModuleDistance);
    } else if (!distances.has(module)) {
      distances.set(module, 0);
    }
  }

  return distances;
}
