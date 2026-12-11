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
  /**
   * The peer packages the plugin requires, with the version range each must
   * satisfy.
   *
   * A range follows the `semver` package's grammar: `^`, `~`, `>=`, `>`, `<=`,
   * `<`, `=`, an exact version, `*`, and combinations such as
   * `>=1.0.0 <2.0.0`. Partial versions are allowed (`^1`, `~1.2`), and
   * prerelease precedence follows SemVer: a prerelease version satisfies only
   * a range that names a prerelease on the same version (`^2.0.0-alpha.0`
   * accepts `2.0.0-alpha.0` but `^2.0.0` does not).
   *
   * Every entry is a hard requirement, and a plugin declares only peers it
   * needs: a declared peer that cannot be resolved, a range the installed
   * version does not satisfy, a malformed range, or a malformed installed
   * version all fail the boot with `INVALID_CONFIGURATION`, naming the plugin,
   * the peer, the required range, and the actual version.
   *
   * Only `@aponiajs/*` peers resolve at boot, to the running framework
   * version, because every publishable package shares one synchronized
   * version. Any other peer name is unresolvable at boot — the runtime never
   * reads an installed manifest — so a plugin that needs a non-framework peer
   * checks it in its own `forRoot` validation instead of declaring it here.
   */
  readonly peerDependencies?: Readonly<Record<string, string>>;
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
