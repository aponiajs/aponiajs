import { Module } from "../decorators/decorators.ts";
import type { DynamicModule } from "../interfaces/decorators.interface.ts";
import { dynamicModule } from "../modules/module.ts";
import { ModuleRef } from "../modules/module-ref.ts";
import { provideClass } from "../providers/provider.ts";
import { DiscoveryService } from "./discovery.service.ts";

/**
 * Makes `DiscoveryService` available to every module.
 *
 * The module is global: an explorer in any module injects the service
 * without importing anything, and the same singleton resolves everywhere.
 * A module that wants its own seam keeps declaring `DiscoveryService` as
 * a provider, as `CqrsModule` does; importing this module is the
 * application-wide form of the same registration.
 *
 * What this module does not do: enumerate the graph. Controller and
 * provider discovery by metadata key needs a graph source the container
 * provides, and that is a later step; `DiscoveryService` resolves the
 * registries decorators already keep.
 */
@Module({})
export class DiscoveryModule {
  /**
   * Builds the discovery registration.
   *
   * @returns A frozen global dynamic module an application imports.
   */
  static forRoot(): DynamicModule {
    return dynamicModule({
      module: DiscoveryModule,
      global: true,
      imports: Object.freeze([]),
      controllers: Object.freeze([]),
      // A dynamic registration's providers reach the graph as written, so
      // the service is declared with its dependency stated, not as a bare
      // class the decorator lowering would have inferred it from.
      providers: [provideClass(DiscoveryService, [ModuleRef])],
      exports: [DiscoveryService],
    });
  }
}
