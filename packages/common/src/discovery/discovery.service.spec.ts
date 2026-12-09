import { describe, expect, test } from "bun:test";
import { AponiaError } from "../exceptions/aponia-error.ts";
import { ModuleRef } from "../modules/module-ref.ts";
import { DiscoveryService } from "./discovery.service.ts";
import type { Token } from "../interfaces/token.interface.ts";

class ProvidedService {
  readonly name = "provided";
}

class MissingService {}

class AmbiguousService {}

class FailingService {}

class FakeModuleRef extends ModuleRef {
  readonly #instances = new Map<Token<unknown>, unknown>([
    [ProvidedService, new ProvidedService()],
  ]);

  get<T>(token: Token<T>): T {
    if ((token as unknown) === AmbiguousService) {
      throw new AponiaError("AMBIGUOUS_PROVIDER", "Two modules provide it.", {
        token: "AmbiguousService",
      });
    }
    if ((token as unknown) === FailingService) {
      throw new Error("The provider failed while constructing.");
    }
    if (!this.#instances.has(token as Token<unknown>)) {
      throw new AponiaError("MISSING_PROVIDER", "No module provides it.", {
        token: "MissingService",
      });
    }
    return this.#instances.get(token as Token<unknown>) as T;
  }

  resolve<T>(token: Token<T>): T {
    return this.get(token);
  }

  create<T>(token: Token<T>): T {
    return this.get(token);
  }

  registerRequestByContextId(): void {}
}

describe("DiscoveryService.resolveOptional", () => {
  test("returns the instance when the graph provides it", () => {
    const discovery = new DiscoveryService(new FakeModuleRef());
    expect(discovery.resolveOptional(ProvidedService)?.name).toBe("provided");
  });

  test("returns undefined for a token no module provides", () => {
    const discovery = new DiscoveryService(new FakeModuleRef());
    expect(discovery.resolveOptional(MissingService)).toBeUndefined();
  });

  test("rethrows a construction failure instead of treating it as a miss", () => {
    const discovery = new DiscoveryService(new FakeModuleRef());
    expect(() => discovery.resolveOptional(FailingService)).toThrow(
      "The provider failed while constructing.",
    );
  });

  test("rethrows an ambiguous provider instead of treating it as a miss", () => {
    const discovery = new DiscoveryService(new FakeModuleRef());
    expect(() => discovery.resolveOptional(AmbiguousService)).toThrow(AponiaError);
  });
});

describe("DiscoveryService.providersWithMeta", () => {
  test("resolves the provided classes in registry order and skips the rest", () => {
    const discovery = new DiscoveryService(new FakeModuleRef());
    const registry = new Map([
      [ProvidedService, { handler: "greet" }],
      [MissingService, { handler: "missing" }],
    ]);

    const found = discovery.providersWithMeta(registry);
    expect(found).toHaveLength(1);
    const [first] = found;
    expect(first?.token).toBe(ProvidedService);
    expect((first?.instance as ProvidedService | undefined)?.name).toBe("provided");
    expect(first?.meta).toEqual({ handler: "greet" });
    expect(Object.isFrozen(found)).toBe(true);
    expect(Object.isFrozen(found[0])).toBe(true);
  });

  test("returns an empty frozen list when nothing is provided", () => {
    const discovery = new DiscoveryService(new FakeModuleRef());
    const found = discovery.providersWithMeta(new Map([[MissingService, { handler: "missing" }]]));
    expect(found).toEqual([]);
    expect(Object.isFrozen(found)).toBe(true);
  });
});
