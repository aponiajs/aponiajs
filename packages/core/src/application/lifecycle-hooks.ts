import type {
  BeforeApplicationShutdown,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  OnModuleDestroy,
  OnModuleInit,
  OnPluginDestroy,
  OnPluginInit,
} from "@aponiajs/common";
import { isApplicationEnhancerToken } from "@aponiajs/common";
import type { AponiaContainer } from "../injector/container.ts";
import type { ControllerDefinition, ModuleDefinition } from "@aponiajs/common";

/**
 * The contract a hook name belongs to, for the type of the collected callables.
 *
 * @internal
 */
export type LifecycleHookContract =
  | OnModuleInit
  | OnPluginInit
  | OnApplicationBootstrap
  | OnModuleDestroy
  | OnPluginDestroy
  | BeforeApplicationShutdown
  | OnApplicationShutdown;

/**
 * One callable per hooked instance, already bound.
 *
 * @internal
 */
export type LifecycleCall = (signal?: string) => void | Promise<void>;

/**
 * The member names the seven contracts contribute, gathered member by member.
 *
 * `keyof` a union is the intersection of its members' keys, and no two of the
 * seven contracts share a member name, so `keyof LifecycleHookContract` alone is
 * `never`. Distributing over the union is what yields the seven names, and it
 * keeps them derived from the contracts rather than restated beside them, so a
 * renamed or removed contract member fails `bun run check` at every call site.
 */
type LifecycleHookName<T> = T extends unknown ? keyof T : never;

/**
 * The hook an instance declares, if it declares one.
 *
 * The check is the instance's own, which is the mechanism this package already
 * uses for an interceptor's halves: a method written as a class field is an own
 * property of the instance and of no token, so reading it anywhere else would
 * skip the declaration. Binding here rather than at the call site keeps a
 * prototype method's `this` correct and leaves a class field's own arrow
 * function unchanged.
 *
 * A function is read as well as an object, because a function carries
 * properties and a value provider may be one; only a value that can carry
 * neither is skipped, which is what `null` is.
 *
 * @internal
 */
export function lifecycleCallable(
  instance: unknown,
  name: LifecycleHookName<LifecycleHookContract>,
): LifecycleCall | undefined {
  if (instance === null || (typeof instance !== "object" && typeof instance !== "function")) {
    return undefined;
  }

  const candidate = (instance as Record<string, unknown>)[name];
  return typeof candidate === "function" ? (candidate as LifecycleCall).bind(instance) : undefined;
}

/**
 * Every hook the graph declares for one moment, in the order a boot reaches
 * them: modules in graph order — post-order, so a module that imports another
 * comes first — and within a module its providers in declaration order, then
 * its controllers.
 *
 * **Once per instance, not once per entry.** One object can be reached through
 * more than one entry: an alias resolves to its target, and a provider a module
 * exports is the same instance its importers resolve. Walking entries alone
 * would call one object's hook once per entry, which is a pool opened twice and
 * a timer started twice for one object — the hooks are a fact about the
 * instance, and this is what makes them one.
 *
 * **Singletons only.** A provider that declares a `"request"` or `"transient"`
 * scope has no hook timing yet — its instances do not exist when this runs —
 * so scoped entries are skipped rather than resolved. Resolving one here would
 * fail the boot with `UNSUPPORTED_PROVIDER_SCOPE` for a declaration the
 * container otherwise accepts. Grouping is by (module, scope) in shape: when a
 * scope lands, its instances get their own collection point with their own
 * timing, and this pass keeps collecting exactly the singleton group.
 *
 * @internal
 */
export interface LifecycleCollectionOptions {
  /** Whether controllers take part; a provider-only pass states `false`. */
  readonly includeControllers?: boolean;
  /** Whether one controller takes part; a platform states its own descriptor kind. */
  readonly includeController?: (
    controller: ControllerDefinition,
    module: ModuleDefinition,
  ) => boolean;
  /**
   * Whether the module order is reversed for a stopping pass.
   *
   * Nest reverses the modules — root first, deepest last — and keeps each
   * module's own declaration order. Reversing the flat call list instead would
   * also reverse the providers inside one module, which is a different order.
   */
  readonly reverseModules?: boolean;
}

/** Collects lifecycle hook calls across the compiled module graph in distance order. */
export function collectLifecycleCalls(
  container: AponiaContainer,
  name: LifecycleHookName<LifecycleHookContract>,
  options: boolean | LifecycleCollectionOptions = true,
): LifecycleCall[] {
  const settings = typeof options === "boolean" ? { includeControllers: options } : options;
  const includeControllers = settings.includeControllers ?? true;
  const includeController = settings.includeController ?? (() => true);
  const modules = container.graph.lifecycleModules();
  const orderedModules = settings.reverseModules === true ? [...modules].reverse() : modules;
  const calls: LifecycleCall[] = [];
  const collected = new Set<unknown>();

  const collect = (instance: unknown): void => {
    if (collected.has(instance)) {
      return;
    }
    collected.add(instance);

    const call = lifecycleCallable(instance, name);
    if (call) {
      calls.push(call);
    }
  };

  for (const module of orderedModules) {
    // A module class can declare the same lifecycle hooks as a provider; Nest
    // runs them as part of the module, before its providers.
    const moduleInstance = moduleInstanceOf(module);
    if (moduleInstance !== undefined) {
      collect(moduleInstance);
    }
    for (const provider of module.providers) {
      // An `APP_*` token is a pseudo-provider: it names enhancers to collect,
      // not an instance whose lifecycle hook runs.
      if (isApplicationEnhancerToken(provider.provide)) {
        continue;
      }
      // A provider whose dependencies bubble its lifetime to "request" has no
      // instance at this moment either, so it is skipped with the declared
      // request-scoped and transient ones.
      if (container.providerScope(module, provider) !== "singleton") {
        continue;
      }
      collect(container.resolveProvider(module, provider));
    }
    if (includeControllers) {
      for (const controller of module.controllers) {
        if (!includeController(controller, module)) {
          continue;
        }
        if (container.controllerScope(module, controller) === "request") {
          continue;
        }
        collect(container.instantiateController(module, controller));
      }
    }
  }

  return calls;
}

const moduleInstances = new WeakMap<ModuleDefinition, unknown>();

/** One module-class instance per module, shared by every lifecycle pass. */
function moduleInstanceOf(module: ModuleDefinition): unknown {
  if (module.moduleClass === undefined) {
    return undefined;
  }
  if (moduleInstances.has(module)) {
    return moduleInstances.get(module);
  }
  const instance = Reflect.construct(module.moduleClass, []);
  moduleInstances.set(module, instance);
  return instance;
}

/**
 * The plan a boot attaches for `close()`: the shutdown half, in order.
 *
 * @internal
 */
export type ApplicationShutdown = (
  closeActiveConnections?: boolean,
  signal?: string,
) => Promise<void>;

const lifecycleKey: unique symbol = Symbol.for("aponia.application.lifecycle");

/**
 * Attaches the shutdown plan to the native application it belongs to.
 *
 * The property is non-enumerable, non-writable, and non-configurable for the
 * same reason the boot record's is: Elysia composes by walking an instance's
 * keys, and an application no boot produced must read as `undefined` rather
 * than as an empty plan. Rides a symbol rather than a constructor parameter so
 * `AponiaApplication`'s public signature does not change.
 *
 * @internal
 */
export function attachApplicationShutdown(
  application: object,
  shutdown: ApplicationShutdown,
): void {
  Object.defineProperty(application, lifecycleKey, {
    value: shutdown,
    enumerable: false,
    writable: false,
    configurable: false,
  });
}

/**
 * The shutdown plan a boot attached, or `undefined` for an application no boot produced.
 *
 * @internal
 */
export function readApplicationShutdown(application: unknown): ApplicationShutdown | undefined {
  return (application as { [lifecycleKey]?: ApplicationShutdown } | null | undefined)?.[
    lifecycleKey
  ];
}
