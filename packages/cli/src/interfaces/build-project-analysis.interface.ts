import type { AnalyzedController } from "./controller-routes.interface.ts";
import type { AnalyzedModule } from "./module-descriptors.interface.ts";
import type { AnalyzedDynamicModuleBinding } from "./dynamic-module-descriptor.interface.ts";
import type {
  ControllerInvokerProvenance,
  EmittedControllerInvokers,
} from "./controller-invokers.interface.ts";
import type { EmittedModuleDescriptors } from "./descriptor-emitter.interface.ts";
import type { EmittedRouteMap } from "./route-map.interface.ts";

/** Selects the same working directory and named project as `aponia build`. */
export interface AnalyzeBuildProjectOptions {
  readonly cwd?: string;
  readonly project?: string;
}

/** Frozen read-only source analysis and emitter decisions, with no filesystem writes. */
export interface BuildProjectAnalysis {
  readonly projectRoot: string;
  readonly sourceRoot: string;
  readonly invokerPath: string;
  readonly descriptorPath: string;
  readonly routeMapPath: string;
  readonly controllers: readonly AnalyzedController[];
  /** Every module declaration the analysis read, across all source files. */
  readonly modules: readonly AnalyzedModule[];
  /** Every dynamic module registration the analysis read, across all source files. */
  readonly dynamicModules: readonly AnalyzedDynamicModuleBinding[];
  readonly provenance: ControllerInvokerProvenance;
  readonly invokers: EmittedControllerInvokers;
  readonly descriptors: EmittedModuleDescriptors;
  readonly routeMap: EmittedRouteMap;
}

/**
 * How many of a project's routes the generated descriptors cover, counted
 * from the descriptors that were generated.
 *
 * A route counts as covered when the module that declares its controller was
 * emitted into the descriptor artifact: a declined route sinks its module,
 * and a declined module sinks every module that imports it, so coverage is a
 * property of the emitted modules, not of the routes one by one. A controller
 * no module declares is not served at all and counts in neither total.
 */
export interface DescriptorCoverage {
  /** The routes the project's modules declare, in total. */
  readonly totalRoutes: number;
  /** The routes whose declaring module was emitted. */
  readonly coveredRoutes: number;
  /** `coveredRoutes / totalRoutes`, or `1` when the project declares no routes. */
  readonly coverage: number;
  /** The modules the emitter lowered, in declaration order. */
  readonly coveredModules: readonly string[];
  /** The routes no generated descriptor covers, as `"Module.Controller.method"`, in declaration order. */
  readonly uncoveredRoutes: readonly string[];
}
