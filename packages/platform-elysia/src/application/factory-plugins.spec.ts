import { describe, expect, test } from "bun:test";
import { defineModule, isModuleDefinition } from "@aponiajs/common";
import { createContainer } from "@aponiajs/core";
import { Elysia, type AnyElysia } from "elysia";
import { withInertFactoryPluginModules } from "./factory-plugins.ts";
import { aponiaVersion } from "../version.ts";
import type { ElysiaPlugin } from "../plugins/plugin.types.ts";

describe("withInertFactoryPluginModules", () => {
  test("returns the root unchanged when the option names no plugin", () => {
    const root = defineModule({ id: "NoPluginRoot" });

    expect(withInertFactoryPluginModules(root, undefined)).toBe(root);
    expect(withInertFactoryPluginModules(root, [])).toBe(root);
    expect(withInertFactoryPluginModules(root, [undefined])).toBe(root);
  });

  test("registers one inert module per defined plugin, carrying only metadata", () => {
    const root = defineModule({ id: "FactoryPluginRoot" });
    const plugin = new Elysia({ name: "clock" }).get("/clock", () => "tick");

    const augmented = withInertFactoryPluginModules(root, [plugin]);

    expect(augmented).not.toBe(root);
    expect(Object.isFrozen(augmented)).toBe(true);
    expect(augmented.imports).toHaveLength(1);
    const [inert] = augmented.imports;
    expect(isModuleDefinition(inert)).toBe(true);
    if (!isModuleDefinition(inert)) {
      throw new Error("Expected the inert import to be a module definition.");
    }
    expect(inert.id).toBe("plugin:clock");
    expect(inert.pluginMetadata).toEqual({ name: "clock", version: aponiaVersion });
    expect(inert.providers).toEqual([]);
    expect(inert.controllers).toEqual([]);
    expect(inert.imports).toEqual([]);
    expect(inert.exports).toEqual([]);
    expect(Object.isFrozen(inert)).toBe(true);
    // The caller's root is never mutated: the original imports stay as they
    // were, and the augmented root is a new object.
    expect(root.imports).toEqual([]);
  });

  test("names an unnamed plugin and a plugin function both as plugin", () => {
    const root = defineModule({ id: "UnnamedRoot" });
    const unnamed = new Elysia().get("/unnamed", () => "unnamed");
    const functional: ElysiaPlugin = (app: AnyElysia) => app.get("/functional", () => "functional");

    const augmented = withInertFactoryPluginModules(root, [unnamed, functional]);

    expect(augmented.imports.map((entry) => resolveId(entry))).toEqual([
      "plugin:plugin",
      "plugin:plugin#2",
    ]);
  });

  test("disambiguates two plugins with the same name", () => {
    const root = defineModule({ id: "DuplicateRoot" });
    const first = new Elysia({ name: "dup" }).get("/dup-one", () => "one");
    const second = new Elysia({ name: "dup" }).get("/dup-two", () => "two");

    const augmented = withInertFactoryPluginModules(root, [first, second]);

    expect(augmented.imports.map((entry) => resolveId(entry))).toEqual([
      "plugin:dup",
      "plugin:dup#2",
    ]);
  });

  test("disambiguates against a module id the graph already claims", () => {
    const claimed = defineModule({ id: "plugin:clock" });
    const root = defineModule({ id: "CollisionRoot", imports: [claimed] });
    const plugin = new Elysia({ name: "clock" }).get("/clock", () => "tick");

    const augmented = withInertFactoryPluginModules(root, [plugin]);

    expect(augmented.imports.map((entry) => resolveId(entry))).toEqual([
      "plugin:clock",
      "plugin:clock#2",
    ]);
  });

  test("the augmented root compiles, and inspect() lists the inert module", () => {
    const root = defineModule({ id: "InspectRoot" });
    const plugin = new Elysia({ name: "clock" }).get("/clock", () => "tick");

    const container = createContainer(withInertFactoryPluginModules(root, [plugin]));
    const inspection = container.graph.inspect();

    // A plugin with no providers does not break graph compilation: the
    // container builds, and the inert module is visible in the inspection
    // with its metadata, beside the root.
    expect(inspection.root).toBe("InspectRoot");
    expect(inspection.modules.map((module) => module.id)).toEqual(["plugin:clock", "InspectRoot"]);
    const [inert] = inspection.modules;
    expect(inert?.pluginMetadata).toEqual({ name: "clock", version: aponiaVersion });
    expect(inert?.providers).toEqual([]);
    expect(inert?.controllers).toEqual([]);
  });

  test("skips undefined entries without shifting the names that follow", () => {
    const root = defineModule({ id: "SkippedRoot" });
    const plugin = new Elysia({ name: "kept" }).get("/kept", () => "kept");

    const augmented = withInertFactoryPluginModules(root, [undefined, plugin, undefined]);

    expect(augmented.imports.map((entry) => resolveId(entry))).toEqual(["plugin:kept"]);
  });
});

function resolveId(entry: unknown): string {
  if (isModuleDefinition(entry)) {
    return entry.id;
  }
  throw new Error("Expected the import to be a module definition.");
}
