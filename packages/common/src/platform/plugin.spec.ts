import { describe, expect, test } from "bun:test";
import { Module } from "../decorators/decorators.ts";
import type { DynamicModule } from "../interfaces/decorators.interface.ts";
import { definePluginModule, freezePluginMetadata, getModulePluginMetadata } from "./plugin.ts";
import { compileRootModule } from "../modules/module-compiler.ts";
import { isModuleDefinition } from "../modules/module-definition.ts";
import { dynamicModule } from "../modules/module.ts";
import type { ModuleDefinition } from "../interfaces/module.interface.ts";

/** Walks a compiled root definition depth-first, root first. */
function collectModules(root: ModuleDefinition): ModuleDefinition[] {
  const found: ModuleDefinition[] = [root];
  for (const entry of root.imports) {
    if (isModuleDefinition(entry)) {
      found.push(...collectModules(entry));
    }
  }
  return found;
}

@Module({})
class StampedModule {
  static forRoot(options: { enabled?: boolean } = {}): DynamicModule {
    return dynamicModule({
      module: StampedModule,
      providers: [],
      ...(options.enabled === undefined ? {} : { global: options.enabled }),
    });
  }

  static forRootAsync(): DynamicModule {
    return dynamicModule({ module: StampedModule, providers: [] });
  }
}

@Module({})
class OwnPluginModule {
  static forRoot(): DynamicModule {
    return dynamicModule({
      module: OwnPluginModule,
      pluginMetadata: { name: "own", version: "1.0.0" },
    });
  }
}

@Module({
  pluginMetadata: {
    name: "declared",
    version: "1.0.0",
    description: "Declared on the decorator.",
  },
})
class DeclaredModule {
  static forRoot(): DynamicModule {
    return dynamicModule({
      module: DeclaredModule,
      pluginMetadata: { name: "registered", version: "2.0.0" },
    });
  }
}

describe("definePluginModule", () => {
  test("stamps frozen metadata on the class and copies the declared lists", () => {
    const requires = ["cache"];
    const capabilities = ["http"];
    const plugin = definePluginModule(StampedModule, {
      name: "stamped",
      version: "2.0.0",
      requires,
      capabilities,
    });

    expect(plugin.metadata.name).toBe("stamped");
    expect(plugin.metadata.version).toBe("2.0.0");
    expect(Object.isFrozen(plugin.metadata)).toBe(true);
    expect(Object.isFrozen(plugin.metadata.requires)).toBe(true);
    expect(Object.isFrozen(plugin.metadata.capabilities)).toBe(true);
    requires.push("events");
    capabilities.push("websockets");
    expect(plugin.metadata.requires).toEqual(["cache"]);
    expect(plugin.metadata.capabilities).toEqual(["http"]);
  });

  test("stamps every registration the wrapped methods return", () => {
    const plugin = definePluginModule(StampedModule, {
      name: "stamped",
      version: "2.0.0",
    });

    const sync = plugin.forRoot({ enabled: true });
    expect(sync.pluginMetadata?.name).toBe("stamped");
    expect(Object.isFrozen(sync)).toBe(true);
    expect(sync.global).toBe(true);
    expect(plugin.forRootAsync().pluginMetadata?.name).toBe("stamped");
  });

  test("keeps a registration's own plugin over the class stamp", () => {
    const plugin = definePluginModule(OwnPluginModule, {
      name: "stamped",
      version: "2.0.0",
    });

    expect(plugin.forRoot().pluginMetadata?.name).toBe("own");
  });

  test("restamping replaces the metadata without wrapping the method twice", () => {
    const plugin = definePluginModule(StampedModule, {
      name: "stamped",
      version: "2.0.0",
    });
    expect(plugin.forRoot().pluginMetadata?.name).toBe("stamped");

    const restamped = definePluginModule(StampedModule, {
      name: "restamped",
      version: "3.0.0",
    });
    expect(restamped.forRoot().pluginMetadata?.name).toBe("restamped");
    // The second stamp did not wrap the method twice: the registration still
    // carries one plugin and the call still reaches the original method.
    expect(restamped.forRoot({ enabled: true }).global).toBe(true);
  });
});

describe("freezePluginMetadata", () => {
  test("freezes the metadata and copies its lists", () => {
    const peerDependencies = { "@aponiajs/core": "^1.0.0" };
    const frozen = freezePluginMetadata({
      name: "cache",
      version: "1.0.0",
      peerDependencies,
      requires: ["events"],
    });
    expect(Object.isFrozen(frozen)).toBe(true);
    expect(Object.isFrozen(frozen.requires)).toBe(true);
    expect(frozen.requires).toEqual(["events"]);
    // The manifest is copied and frozen, so a caller cannot rewrite what a
    // boot already checked by holding the record it passed in.
    expect(Object.isFrozen(frozen.peerDependencies)).toBe(true);
    expect(frozen.peerDependencies).toEqual({ "@aponiajs/core": "^1.0.0" });
    peerDependencies["@aponiajs/core"] = "^2.0.0";
    expect(frozen.peerDependencies).toEqual({ "@aponiajs/core": "^1.0.0" });
  });
});

describe("plugin metadata in the compiled graph", () => {
  test("carries a decorator-declared plugin onto the module definition", () => {
    @Module({ imports: [DeclaredModule] })
    class AppModule {}

    const compiled = compileRootModule(AppModule);
    const [declared] = collectModules(compiled).filter((module) => module.id === "DeclaredModule");
    expect(declared?.pluginMetadata?.name).toBe("declared");
    expect(declared?.pluginMetadata?.description).toBe("Declared on the decorator.");
  });

  test("carries a class-stamped plugin onto the module definition", () => {
    definePluginModule(StampedModule, { name: "stamped", version: "2.0.0" });
    @Module({ imports: [StampedModule] })
    class AppModule {}

    const compiled = compileRootModule(AppModule);
    const [stamped] = collectModules(compiled).filter((module) => module.id === "StampedModule");
    expect(stamped?.pluginMetadata?.name).toBe("stamped");
  });

  test("prefers a registration's plugin over the decorator's declaration", () => {
    @Module({ imports: [DeclaredModule.forRoot()] })
    class AppModule {}

    const compiled = compileRootModule(AppModule);
    const [declared] = collectModules(compiled).filter((module) => module.id === "DeclaredModule");
    expect(declared?.pluginMetadata?.name).toBe("registered");
  });
});

describe("getModulePluginMetadata", () => {
  test("returns undefined for a module that is not a plugin", () => {
    @Module({})
    class PlainModule {}
    @Module({ imports: [PlainModule] })
    class AppModule {}

    const compiled = compileRootModule(AppModule);
    const [plain] = collectModules(compiled).filter((module) => module.id === "PlainModule");
    expect(plain).toBeDefined();
    expect(getModulePluginMetadata(plain!)).toBeUndefined();
  });
});
