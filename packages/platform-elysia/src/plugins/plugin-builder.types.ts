import type { AponiaPlugin, DynamicModule, ModuleAsyncOptions } from "@aponiajs/common";
import type { ElysiaPlugin } from "./plugin.types.ts";
import type { PluginModuleOptions } from "./plugin.types.ts";

export type { AsyncPluginOptions } from "@aponiajs/common";

/**
 * Module shape returned by `wrapElysiaPlugin`.
 *
 * A full `AponiaPlugin`: the wrapped plugin's name and the bridge's release
 * are its metadata, and `forRootAsync` accepts the same three asynchronous
 * arms every configurable module does.
 */
export interface ElysiaBridgePluginModule<TOptions> extends AponiaPlugin<TOptions> {
  /** Registers the wrapped native Elysia plugin with options. */
  forRoot(options?: TOptions, key?: string): DynamicModule;
  /** Registers the wrapped native Elysia plugin with asynchronous options. */
  forRootAsync(options: ModuleAsyncOptions<TOptions> & PluginModuleOptions): DynamicModule;
}

/**
 * Definition for wrapping an official or community Elysia plugin.
 */
export interface ElysiaBridgePluginDefinition<TOptions> {
  /** Unique name of the plugin. */
  readonly name: string;
  /** Factory or Elysia plugin creator function. */
  readonly plugin: (options: TOptions) => ElysiaPlugin;
}
