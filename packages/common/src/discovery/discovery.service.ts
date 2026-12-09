import { Inject, Injectable } from "../decorators/decorators.ts";
import { AponiaError } from "../exceptions/aponia-error.ts";
import { ModuleRef } from "../modules/module-ref.ts";
import type { ClassToken, Token } from "../interfaces/token.interface.ts";

/**
 * One provider a decorator registry named, resolved from the container.
 *
 * The `meta` is whatever the registry recorded for the class — the handler
 * metadata a decorator wrote, the schedule a method carries — and the
 * `instance` is the singleton the boot built for it. A class the boot does
 * not provide never appears, so an explorer never resolves a handler the
 * application never registered.
 */
export interface DiscoveredProvider<TMeta, TInstance = unknown> {
  /** The class token the registry named. */
  readonly token: ClassToken<TInstance>;
  /** The singleton instance the container built for the token. */
  readonly instance: TInstance;
  /** The metadata the registry recorded for the token. */
  readonly meta: TMeta;
}

/**
 * The one seam that resolves decorator registries through the container.
 *
 * Every explorer used to duplicate the same shape: read a global registry of
 * classes, resolve each through `ModuleRef` with `strict: false`, swallow the
 * miss, and keep the hits. That duplication meant every explorer owned its
 * own resolution failure and its own ordering, and a new decorator family had
 * to invent the seam again. The service owns the seam once; explorers keep
 * owning their registries and their metadata.
 *
 * The service resolves through the module-bound `ModuleRef` the container
 * provides, so a provider visible to the module that injects the service is
 * visible here, and nothing outside the graph is. A module that uses the
 * service declares it as a provider, the same way it declares any service.
 *
 * What this service does not do: enumerate the graph. Controller and provider
 * discovery by metadata key needs a graph source the container provides, and
 * that is a later step; registries are the existing source, and the service
 * resolves them.
 */
@Injectable()
export class DiscoveryService {
  readonly #moduleRef: ModuleRef;

  constructor(@Inject(ModuleRef) moduleRef: ModuleRef) {
    this.#moduleRef = moduleRef;
  }

  /**
   * Resolves a token the way an explorer does: the instance when the graph
   * provides it, `undefined` when it does not, and never a throw for a miss.
   *
   * A provider that throws while constructing is not a miss; its failure is
   * rethrown unchanged.
   *
   * @param token - The token to resolve.
   * @returns The instance, or `undefined` when the graph does not provide it.
   */
  resolveOptional<T>(token: Token<T>): T | undefined {
    try {
      return this.#moduleRef.get(token, { strict: false });
    } catch (error) {
      if (error instanceof AponiaError && error.code === "MISSING_PROVIDER") {
        return undefined;
      }
      throw error;
    }
  }

  /**
   * Resolves every class a registry named, in the registry's own order,
   * skipping the classes the boot does not provide.
   *
   * @param registry - The classes to resolve, each with the metadata its decorator recorded.
   * @returns The provided classes with their instances and metadata, in registry order.
   */
  providersWithMeta<TMeta, TInstance>(
    registry: ReadonlyMap<ClassToken<TInstance>, TMeta>,
  ): readonly DiscoveredProvider<TMeta, TInstance>[] {
    const found: DiscoveredProvider<TMeta, TInstance>[] = [];
    for (const [token, meta] of registry) {
      const instance = this.resolveOptional<TInstance>(token);
      if (instance !== undefined) {
        found.push(Object.freeze({ token, instance, meta }));
      }
    }
    return Object.freeze(found);
  }
}
