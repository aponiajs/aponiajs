import type { DynamicModule } from "../interfaces/decorators.interface.ts";
import type { ModuleDefinition } from "../interfaces/module.interface.ts";
import type { AponiaPlugin, PluginMetadata } from "./plugin.interface.ts";

/** The metadata key `definePluginModule` writes on a module class. */
const pluginMetadataKey = Symbol.for("aponia.plugin.metadata");

/** The marker a wrapped registration method carries, so it is never wrapped twice. */
const wrappedRegistrationKey = Symbol.for("aponia.plugin.wrapped-registration");

/**
 * Freezes plugin metadata, copying the capability and requirement lists so a
 * caller cannot mutate a registered plugin by holding the arrays it passed in.
 *
 * @param metadata - The metadata to freeze.
 * @returns The frozen metadata.
 *
 * @internal
 */
export function freezePluginMetadata(metadata: PluginMetadata): PluginMetadata {
  return Object.freeze({
    ...metadata,
    ...(metadata.peerDependencies === undefined
      ? {}
      : { peerDependencies: Object.freeze({ ...metadata.peerDependencies }) }),
    ...(metadata.requires === undefined ? {} : { requires: Object.freeze([...metadata.requires]) }),
    ...(metadata.capabilities === undefined
      ? {}
      : { capabilities: Object.freeze([...metadata.capabilities]) }),
  });
}

/**
 * Reads the plugin metadata `definePluginModule` stamped on a module class.
 *
 * @param moduleClass - The class to read.
 * @returns The frozen metadata, or `undefined` when the class carries none.
 *
 * @internal
 */
export function getClassPluginMetadata(moduleClass: object): PluginMetadata | undefined {
  return Reflect.getOwnMetadata(pluginMetadataKey, moduleClass) as PluginMetadata | undefined;
}

/**
 * Stamps plugin metadata on a module class, returning the class as a plugin.
 *
 * The class keeps its own `forRoot` (and `forRootAsync`/`forFeature` when it
 * declares them); each registration those methods return is stamped with the
 * same frozen metadata, so the metadata reaches the graph whichever way the
 * application imports the module — as a class or through a registration. The
 * class itself carries the metadata under `metadata`, which is what the
 * `AponiaPlugin` contract reads.
 *
 * Wrapping a registration method calls the original with the class as `this`,
 * exactly as a direct call would, and returns a frozen copy of its result
 * carrying `pluginMetadata`; the original method is never otherwise changed.
 *
 * @param moduleClass - The module class to stamp.
 * @param metadata - The metadata identifying the plugin.
 * @returns The same class, typed as a plugin.
 *
 * @example
 * ```ts
 * export const CachePlugin = definePluginModule(CacheModule, {
 *   name: "cache",
 *   version: "1.0.0",
 *   description: "Bounded application cache.",
 * });
 * ```
 */
export function definePluginModule<
  const T extends { forRoot: (...args: never[]) => DynamicModule },
>(moduleClass: T, metadata: PluginMetadata): T & AponiaPlugin {
  const frozen = freezePluginMetadata(metadata);
  Reflect.defineMetadata(pluginMetadataKey, frozen, moduleClass);
  Object.defineProperty(moduleClass, "metadata", {
    value: frozen,
    writable: false,
    enumerable: false,
    configurable: true,
  });

  for (const method of ["forRoot", "forRootAsync", "forFeature"] as const) {
    const original = (moduleClass as Record<string, unknown>)[method];
    if (typeof original !== "function") {
      continue;
    }
    if ((original as unknown as Record<symbol, unknown>)[wrappedRegistrationKey] === true) {
      continue;
    }
    const wrapped = function (...args: never[]): DynamicModule {
      const result = (original as (...args: never[]) => DynamicModule).apply(moduleClass, args);
      // The stamp is read live, not closed over: restamping the class updates
      // what the already-wrapped method stamps, and the wrapper is never
      // wrapped a second time.
      const current = getClassPluginMetadata(moduleClass) ?? frozen;
      // A registration that states its own metadata keeps it; the stamp is the
      // fallback, matching the compiler's registration-over-declaration order.
      return Object.freeze({
        ...result,
        pluginMetadata: result.pluginMetadata ?? current,
      });
    };
    Object.defineProperty(wrapped, wrappedRegistrationKey, { value: true });
    Object.defineProperty(moduleClass, method, {
      value: wrapped,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }

  return moduleClass as T & AponiaPlugin;
}

/**
 * Reads the plugin metadata a module definition carries, if any.
 *
 * @param module - The definition to read.
 * @returns The frozen metadata, or `undefined` when the module is not a plugin.
 */
export function getModulePluginMetadata(module: ModuleDefinition): PluginMetadata | undefined {
  return module.pluginMetadata;
}
