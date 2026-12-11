import { describe, expect, test } from "bun:test";
import { Injectable, Module } from "../decorators/decorators.ts";
import { compileRootModule } from "../modules/module-compiler.ts";
import { DiscoveryModule } from "./discovery.module.ts";
import { DiscoveryService } from "./discovery.service.ts";

describe("DiscoveryModule registration contract", () => {
  test("is global, frozen, and exports DiscoveryService", () => {
    const definition = DiscoveryModule.forRoot();

    expect(definition.module).toBe(DiscoveryModule);
    expect(definition.id).toBe("DiscoveryModule");
    expect(definition.global).toBe(true);
    const [provider] = definition.providers ?? [];
    expect(provider).toMatchObject({ kind: "class", provide: DiscoveryService });
    expect(definition.exports).toContain(DiscoveryService);
    expect(Object.isFrozen(definition)).toBe(true);
  });

  test("keeps two registrations' identities independent", () => {
    const first = DiscoveryModule.forRoot();
    const second = DiscoveryModule.forRoot();

    expect(first.instanceId).not.toBe(second.instanceId);
    expect(first.instanceId).toBeTypeOf("symbol");
  });

  test("lowers into the graph as a global module exporting the service", () => {
    @Injectable()
    class ExplorerService {
      constructor(readonly discovery: DiscoveryService) {}
    }

    @Module({ providers: [ExplorerService] })
    class FeatureModule {}

    @Module({ imports: [DiscoveryModule.forRoot(), FeatureModule] })
    class AppModule {}

    const compiled = compileRootModule(AppModule);
    const [discovery] = compiled.imports.filter(
      (entry) => typeof entry !== "function" && "global" in entry && entry.global === true,
    ) as { readonly global?: boolean; readonly exports?: readonly unknown[] }[];

    expect(discovery).toBeDefined();
    expect(discovery?.exports).toContain(DiscoveryService);

    const [feature] = compiled.imports.filter(
      (entry) =>
        typeof entry !== "function" &&
        "moduleClass" in entry &&
        entry.moduleClass === FeatureModule,
    );
    expect(feature).toBeDefined();
  });
});
