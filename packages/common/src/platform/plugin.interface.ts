import type { DynamicModule } from "../interfaces/decorators.interface.ts";
import type { ModuleAsyncOptions } from "../interfaces/module.interface.ts";

/**
 * The metadata every plugin declares, so a boot can name, order, and check
 * what it installed without reading the plugin's own code.
 *
 * A plugin is any module registration that carries this metadata — a feature
 * package's `forRoot` registration, a wrapped native plugin, or a module class
 * stamped by `definePluginModule`. The metadata is data, never behavior: the
 * graph carries it on the module definition and `ModuleGraph.inspect()` lists
 * it, so Devtools and `aponia build` read the same answer.
 */
export interface PluginMetadata {
  /** The plugin's stable name, such as `"cache"` or `"cors"`. */
  readonly name: string;
  /** The plugin's semantic version, matching the package release that ships it. */
  readonly version: string;
  /** One line saying what the plugin adds. */
  readonly description?: string;
  /** The plugin names that must be registered before this one. */
  readonly requires?: readonly string[];
  /** The platform capabilities the plugin needs, as `requirePlatformCapabilities` names them. */
  readonly capabilities?: readonly string[];
}

/**
 * The one contract every plugin speaks, whatever its registration shape.
 *
 * A `DynamicModule` registration already is a plugin when it carries
 * `PluginMetadata`; this interface states the registration surface a caller
 * reads without knowing which module class wrote it. `forRoot` is the
 * canonical registration; `forRootAsync` covers the three asynchronous arms
 * `ModuleAsyncOptions` states; `forFeature` is the named-feature spelling
 * for modules that offer one.
 */
export interface AponiaPlugin<TOptions = unknown> {
  /** The metadata identifying this plugin. */
  readonly metadata: PluginMetadata;
  /** Registers the plugin with literal options. */
  forRoot(options?: TOptions): DynamicModule;
  /** Registers the plugin with options a factory, class, or existing provider builds. */
  forRootAsync?(options: ModuleAsyncOptions<TOptions>): DynamicModule;
  /** Registers one named feature of the plugin, where the plugin offers that spelling. */
  forFeature?(...args: never[]): DynamicModule;
}
