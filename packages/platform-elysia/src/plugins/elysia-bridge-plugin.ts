import {
  Module,
  createToken,
  definePluginModule,
  moduleOptionsProviders,
  provideFactory,
  provideValue,
  type DynamicModule,
  type ModuleAsyncOptions,
} from "@aponiajs/common";
import { ELYSIA_PLUGIN, provideElysiaPlugin } from "./plugin.module.ts";
import { aponiaVersion } from "../version.ts";
import type {
  ElysiaBridgePluginDefinition,
  ElysiaBridgePluginModule,
} from "./plugin-builder.types.ts";
import type { PluginModuleOptions } from "./plugin.types.ts";

/**
 * Wraps an official or community Elysia plugin into a first-class Aponia module.
 *
 * The returned module is a full `AponiaPlugin`: it carries the wrapped
 * plugin's name and the release that ships the bridge as its metadata, so the
 * graph lists it in `inspect()`, and its `forRootAsync` accepts the same
 * three asynchronous arms every configurable module does — a factory, a
 * factory class, or an existing provider — through `moduleOptionsProviders`.
 *
 * @param definition - Name and Elysia plugin function.
 * @returns A module with `forRoot` and `forRootAsync` methods.
 */
export function wrapElysiaPlugin<TOptions = Record<string, unknown>>(
  definition: ElysiaBridgePluginDefinition<TOptions>,
): ElysiaBridgePluginModule<TOptions> {
  const optionsToken = createToken<TOptions>(`aponia.plugin.${definition.name}.options`);

  @Module({})
  class ElysiaBridgePluginModuleImpl {
    static forRoot(options: TOptions = {} as TOptions, key?: string): DynamicModule {
      const nativePlugin = definition.plugin(options);

      const moduleKey = key ?? definition.name;
      const id = `PluginModule[${moduleKey}]`;
      const instanceId = Symbol.for(`aponia.plugin.${definition.name}:${moduleKey}`);

      return Object.freeze({
        module: ElysiaBridgePluginModuleImpl,
        id,
        instanceId,
        imports: Object.freeze([]),
        providers: Object.freeze([
          provideValue(optionsToken, options),
          provideValue(ELYSIA_PLUGIN, nativePlugin),
          ...provideElysiaPlugin(moduleKey),
        ]),
        exports: Object.freeze([]),
      });
    }

    static forRootAsync(
      asyncOptions: ModuleAsyncOptions<TOptions> & PluginModuleOptions,
    ): DynamicModule {
      const moduleKey = asyncOptions.key ?? definition.name;
      const id = `PluginModule[${moduleKey}]`;
      const instanceId = Symbol.for(`aponia.plugin.${definition.name}:${moduleKey}`);

      return Object.freeze({
        module: ElysiaBridgePluginModuleImpl,
        id,
        instanceId,
        imports: Object.freeze([...(asyncOptions.imports ?? [])]),
        providers: Object.freeze([
          ...moduleOptionsProviders(optionsToken, asyncOptions),
          provideFactory(ELYSIA_PLUGIN, [optionsToken], (resolvedOptions: TOptions) =>
            definition.plugin(resolvedOptions),
          ),
          ...provideElysiaPlugin(moduleKey),
        ]),
        exports: Object.freeze([]),
      });
    }
  }

  // Stamps the wrapped plugin's metadata on the class, so every registration
  // its methods return carries it into the graph.
  return definePluginModule(ElysiaBridgePluginModuleImpl, {
    name: definition.name,
    version: aponiaVersion,
  });
}
