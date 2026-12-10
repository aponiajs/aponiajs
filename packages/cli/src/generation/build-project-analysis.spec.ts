import { describe, expect, test } from "bun:test";
import { countDescriptorCoverage } from "./build-project-analysis.ts";
import type { AnalyzedController } from "../interfaces/controller-routes.interface.ts";
import type { AnalyzedModule } from "../interfaces/module-descriptors.interface.ts";
import type { DeclinedDescriptor } from "../interfaces/descriptor-emitter.interface.ts";

function moduleWith(name: string, controllers: readonly string[]): AnalyzedModule {
  return Object.freeze({
    className: name,
    imports: Object.freeze([]),
    controllers: Object.freeze(
      controllers.map((controller) =>
        Object.freeze({ expression: controller, unreadable: undefined }),
      ),
    ),
    providers: Object.freeze([]),
    exports: Object.freeze([]),
    dependencies: Object.freeze([]),
    collectionUnreadable: Object.freeze([]),
    unreadable: Object.freeze([]),
  });
}

function controllerWith(className: string, methods: readonly string[]): AnalyzedController {
  return Object.freeze({
    className,
    path: `/${className.toLowerCase()}`,
    routes: Object.freeze(
      methods.map((methodName) =>
        Object.freeze({
          method: "GET" as const,
          path: "",
          methodName,
          promiseCapable: false,
          parameters: Object.freeze([]),
          declaresParameters: false,
          usesArgumentsObject: false,
          declaresSynchronousReturn: false,
          enhancers: Object.freeze({
            guards: Object.freeze([]),
            interceptors: Object.freeze([]),
            filters: Object.freeze([]),
            unreadable: undefined,
          }),
          schema: undefined,
          unreadable: undefined,
        }),
      ),
    ),
  });
}

describe("countDescriptorCoverage", () => {
  test("counts every route of every emitted module as covered", () => {
    const coverage = countDescriptorCoverage({
      modules: [moduleWith("AppModule", []), moduleWith("UsersModule", ["UsersController"])],
      controllers: [controllerWith("UsersController", ["list", "create"])],
      declined: [],
    });

    expect(coverage).toStrictEqual({
      totalRoutes: 2,
      coveredRoutes: 2,
      coverage: 1,
      coveredModules: ["AppModule", "UsersModule"],
      uncoveredRoutes: [],
    });
    expect(Object.isFrozen(coverage)).toBe(true);
  });

  test("counts no route of a declined module as covered, and names the uncovered routes", () => {
    const declined: readonly DeclinedDescriptor[] = [
      Object.freeze({
        kind: "module",
        module: "UsersModule",
        reason: "declined",
      }),
    ];
    const coverage = countDescriptorCoverage({
      modules: [moduleWith("AppModule", []), moduleWith("UsersModule", ["UsersController"])],
      controllers: [controllerWith("UsersController", ["list", "create"])],
      declined,
    });

    expect(coverage.totalRoutes).toBe(2);
    expect(coverage.coveredRoutes).toBe(0);
    expect(coverage.coverage).toBe(0);
    expect(coverage.coveredModules).toStrictEqual(["AppModule"]);
    expect(coverage.uncoveredRoutes).toStrictEqual([
      "UsersModule.UsersController.list",
      "UsersModule.UsersController.create",
    ]);
  });

  test("counts a route declined inside an emitted module through its module", () => {
    const declined: readonly DeclinedDescriptor[] = [
      Object.freeze({
        kind: "route",
        module: "UsersModule",
        controller: "UsersController",
        method: "list",
        reason: "declined",
      }),
    ];
    const coverage = countDescriptorCoverage({
      modules: [moduleWith("UsersModule", ["UsersController"])],
      controllers: [controllerWith("UsersController", ["list", "create"])],
      declined,
    });

    // A declined route sinks its module, so both of the module's routes are
    // uncovered even though only one route was reported.
    expect(coverage.coveredRoutes).toBe(0);
    expect(coverage.uncoveredRoutes).toHaveLength(2);
  });

  test("counts a controller shared by two modules as covered when either module was emitted", () => {
    const declined: readonly DeclinedDescriptor[] = [
      Object.freeze({ kind: "module", module: "AdminModule", reason: "declined" }),
    ];
    const coverage = countDescriptorCoverage({
      modules: [
        moduleWith("AdminModule", ["SharedController"]),
        moduleWith("UsersModule", ["SharedController"]),
      ],
      controllers: [controllerWith("SharedController", ["read"])],
      declined,
    });

    expect(coverage.coveredRoutes).toBe(1);
    expect(coverage.uncoveredRoutes).toStrictEqual([]);
  });

  test("reports full coverage for a project that declares no routes", () => {
    const coverage = countDescriptorCoverage({ modules: [], controllers: [], declined: [] });

    expect(coverage).toStrictEqual({
      totalRoutes: 0,
      coveredRoutes: 0,
      coverage: 1,
      coveredModules: [],
      uncoveredRoutes: [],
    });
  });

  test("ignores a controller no module declares", () => {
    const coverage = countDescriptorCoverage({
      modules: [moduleWith("AppModule", [])],
      controllers: [controllerWith("OrphanController", ["read"])],
      declined: [],
    });

    expect(coverage.totalRoutes).toBe(0);
    expect(coverage.coveredRoutes).toBe(0);
  });

  test("ignores a module entry that names a controller the analysis never read", () => {
    const coverage = countDescriptorCoverage({
      modules: [moduleWith("AppModule", ["ExternalController"])],
      controllers: [],
      declined: [],
    });

    // The entry names a controller from outside the analyzed source, so there
    // is no route plan to count — neither covered nor uncovered.
    expect(coverage.totalRoutes).toBe(0);
    expect(coverage.coveredRoutes).toBe(0);
    expect(coverage.uncoveredRoutes).toStrictEqual([]);
  });
});
