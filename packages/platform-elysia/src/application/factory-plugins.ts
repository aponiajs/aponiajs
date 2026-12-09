import { resolveForwardRef, type ModuleDefinition } from "@aponiajs/common";
import type { ElysiaPlugin } from "../plugins/plugin.types.ts";
import { aponiaVersion } from "../version.ts";

/**
 * The prefix an inert factory-plugin module id carries, so the graph names
 * what the `plugins` option contributed and nothing else can claim that name
 * by accident: a module class name cannot contain `":"`, and a dynamic
 * registration that does is disambiguated below.
 */
const inertPluginIdPrefix = "plugin:";

/**
 * Registers each plugin the factory option mounted as an inert module in the
 * graph.
 *
 * The module carries only `pluginMetadata` — the plugin's name and the
 * framework version that mounted it — and no providers, controllers, or
 * imports, so it never mounts the plugin a second time, never resolves
 * anything from the container, and never runs a lifecycle hook. It exists so
 * the graph can name what the option mounted: `ModuleGraph.inspect()` lists
 * it, Devtools `/graph` shows it, and the boot-time manifest check reads it.
 *
 * The input root is returned unchanged when the option names no plugin, so a
 * boot without the option compiles exactly the graph it compiled before.
 * Otherwise a new frozen root is returned with the inert modules appended to
 * its imports; the caller's root is never mutated, and the compiled
 * descriptor the boot cached stays shared between boots.
 *
 * @param root - The compiled root the container builds from.
 * @param plugins - The factory option's entries, with `undefined` skipped.
 * @returns The root to compile, with one inert module per defined plugin.
 *
 * @internal
 */
export function withInertFactoryPluginModules(
  root: ModuleDefinition,
  plugins: readonly (ElysiaPlugin | undefined)[] | undefined,
): ModuleDefinition {
  const defined = (plugins ?? []).filter((plugin): plugin is ElysiaPlugin => plugin !== undefined);
  if (defined.length === 0) {
    return root;
  }

  const taken = new Set<string>();
  for (const entry of root.imports) {
    taken.add(resolveForwardRef(entry).id);
  }
  const inertModules = defined.map((plugin) => {
    const name = factoryPluginName(plugin);
    return inertFactoryPluginModule(allocateInertPluginId(name, taken), name);
  });

  return Object.freeze({
    ...root,
    imports: Object.freeze([...root.imports, ...inertModules]),
  });
}

/**
 * Reads the name a factory plugin mounted under, or `"plugin"` when the entry
 * carries none.
 *
 * Elysia 2 keeps the instance name on the runtime `~config` property, which
 * its public types do not expose as a readable value, so the read is
 * structural: a plugin function, an array of instances, or a promised plugin
 * carries no single name to read.
 */
function factoryPluginName(plugin: ElysiaPlugin): string {
  const config = (plugin as unknown as { readonly "~config"?: { readonly name?: unknown } })[
    "~config"
  ];
  const name = config?.name;
  return typeof name === "string" && name !== "" ? name : "plugin";
}

/** Allocates an inert module id no module in the graph already claims. */
function allocateInertPluginId(name: string, taken: Set<string>): string {
  let id = `${inertPluginIdPrefix}${name}`;
  let suffix = 2;
  while (taken.has(id)) {
    id = `${inertPluginIdPrefix}${name}#${suffix}`;
    suffix += 1;
  }
  taken.add(id);
  return id;
}

/** One inert module: metadata only, nothing the container can instantiate. */
function inertFactoryPluginModule(id: string, name: string): ModuleDefinition {
  return Object.freeze({
    id,
    pluginMetadata: Object.freeze({ name, version: aponiaVersion }),
    imports: Object.freeze([]),
    controllers: Object.freeze([]),
    providers: Object.freeze([]),
    exports: Object.freeze([]),
  });
}
