import { join, resolve } from "node:path";
import { analyzeControllerRoutes } from "./controller-routes.ts";
import { emitControllerInvokers } from "./controller-invokers.ts";
import { descriptorModuleFileName, emitModuleDescriptors } from "./descriptor-emitter.ts";
import { analyzeModuleDescriptors } from "./module-descriptors.ts";
import { emitRouteMap, routeMapModuleFileName } from "./route-map.ts";
import {
  readConfiguration,
  resolveInside,
  resolveProject,
  toImportPath,
} from "./project-configuration.ts";
import { collectSourceImports } from "./source-imports.ts";
import { scanSourceFiles } from "./file-scanner.ts";
import type { AnalyzedController } from "../interfaces/controller-routes.interface.ts";
import type { AnalyzedModule } from "../interfaces/module-descriptors.interface.ts";
import type { AnalyzedDynamicModuleBinding } from "../interfaces/dynamic-module-descriptor.interface.ts";
import type { DeclinedDescriptor } from "../interfaces/descriptor-emitter.interface.ts";
import type { DescriptorSourceFile } from "../interfaces/descriptor-emitter.interface.ts";
import type {
  AnalyzeBuildProjectOptions,
  BuildProjectAnalysis,
  DescriptorCoverage,
} from "../interfaces/build-project-analysis.interface.ts";
import { aponiaVersion } from "../version.ts";

/** Fixed invoker artifact filename, relative to the configured source root. */
export const invokerModuleFileName = "invokers.generated.ts";

/**
 * Reads project configuration and sorted source files, then asks both build
 * emitters for their decisions without executing application code or writing files.
 * Empty controller sets and fully declined emission are successful analysis;
 * configuration, source-reading, and ambiguous controller failures reject.
 *
 * @param options - Working directory and optional named project, as for `aponia build`.
 * @returns Frozen controllers, artifact paths, provenance, and unformatted emission results.
 * @example
 * ```ts
 * const analysis = await analyzeBuildProject({ cwd: projectRoot });
 * console.log(analysis.invokers.declined);
 * ```
 */
export async function analyzeBuildProject(
  options: AnalyzeBuildProjectOptions = {},
): Promise<BuildProjectAnalysis> {
  const projectRoot = resolve(options.cwd ?? process.cwd());
  const configuration = await readConfiguration(projectRoot);
  const project = resolveProject(configuration, options.project);
  const sourceRoot = resolveInside(
    projectRoot,
    project.sourceRoot ?? configuration.sourceRoot ?? "src",
  );
  const invokerPath = join(sourceRoot, invokerModuleFileName);
  const descriptorPath = join(sourceRoot, descriptorModuleFileName);
  const routeMapPath = join(sourceRoot, routeMapModuleFileName);
  const sourceFiles = await scanSourceFiles("**/*.ts", sourceRoot, [
    "**/*.spec.ts",
    "**/*.test.ts",
    `**/${invokerModuleFileName}`,
    `**/${descriptorModuleFileName}`,
    `**/${routeMapModuleFileName}`,
  ]);
  const controllers: AnalyzedController[] = [];
  const modules: AnalyzedModule[] = [];
  const dynamicModules: AnalyzedDynamicModuleBinding[] = [];
  const analyzed: DescriptorSourceFile[] = [];
  const imports: Record<string, string> = {};
  for (const file of sourceFiles.toSorted()) {
    const source = await Bun.file(file).text();
    const found = analyzeControllerRoutes(source, file);
    for (const controller of found) {
      if (Object.hasOwn(imports, controller.className)) {
        throw new Error(
          `Two controllers are named "${controller.className}". Rename one; a generated ` +
            `invoker module imports each controller by its class name.`,
        );
      }
      imports[controller.className] = toImportPath(invokerPath, file);
      controllers.push(controller);
    }
    analyzed.push({
      file,
      imports: collectSourceImports(source, file),
      descriptors: analyzeModuleDescriptors(source, file),
      controllers: found,
    });
    modules.push(...analyzed.at(-1)!.descriptors.modules);
    dynamicModules.push(...analyzed.at(-1)!.descriptors.dynamicModules);
  }
  const provenance = Object.freeze({
    framework: aponiaVersion,
    elysia: await resolvePeerVersion(projectRoot),
  });
  return Object.freeze({
    projectRoot,
    sourceRoot,
    invokerPath,
    descriptorPath,
    routeMapPath,
    controllers: Object.freeze(controllers),
    modules: Object.freeze(modules),
    dynamicModules: Object.freeze(dynamicModules),
    provenance,
    invokers: emitControllerInvokers(controllers, imports, provenance),
    descriptors: emitModuleDescriptors(analyzed, descriptorPath, provenance),
    routeMap: emitRouteMap(analyzed, routeMapPath, { framework: provenance.framework }),
  });
}

/**
 * Counts how many of a project's routes the generated descriptors cover.
 *
 * The count is read off the emitter's declines, not off the generated source:
 * a module the emitter declined — whether for its own unreadable declaration
 * or for one of its routes — covers none of its routes, and neither does a
 * module that imports it, because the emitter omits those too. A controller
 * declared by more than one module counts as covered when any declaring
 * module was emitted; a controller no module declares is not served and
 * counts in neither total.
 */
export function countDescriptorCoverage(input: {
  readonly modules: readonly AnalyzedModule[];
  readonly controllers: readonly AnalyzedController[];
  readonly declined: readonly DeclinedDescriptor[];
}): DescriptorCoverage {
  const declinedModules = new Set(input.declined.map((decline) => decline.module));
  const coveredModules = input.modules
    .map((module) => module.className)
    .filter((name) => name.length > 0 && !declinedModules.has(name));
  const coveredModuleNames = new Set(coveredModules);

  const controllerByName = new Map(
    input.controllers.map((controller) => [controller.className, controller]),
  );
  // A controller's declaring modules, by controller class name.
  const declaringModules = new Map<string, string[]>();
  for (const module of input.modules) {
    for (const entry of module.controllers) {
      const known = declaringModules.get(entry.expression) ?? [];
      known.push(module.className);
      declaringModules.set(entry.expression, known);
    }
  }

  let totalRoutes = 0;
  let coveredRoutes = 0;
  const uncoveredRoutes: string[] = [];
  for (const [controllerName, modules] of declaringModules) {
    const controller = controllerByName.get(controllerName);
    if (controller === undefined) {
      continue;
    }
    const covered = modules.some((name) => coveredModuleNames.has(name));
    for (const route of controller.routes) {
      totalRoutes += 1;
      if (covered) {
        coveredRoutes += 1;
      } else {
        uncoveredRoutes.push(`${modules[0]}.${controllerName}.${route.methodName}`);
      }
    }
  }

  return Object.freeze({
    totalRoutes,
    coveredRoutes,
    coverage: totalRoutes === 0 ? 1 : coveredRoutes / totalRoutes,
    coveredModules: Object.freeze(coveredModules),
    uncoveredRoutes: Object.freeze(uncoveredRoutes),
  });
}

async function resolvePeerVersion(projectRoot: string): Promise<string | null> {
  try {
    const manifestPath = Bun.resolveSync("elysia/package.json", projectRoot);
    const manifest = (await Bun.file(manifestPath).json()) as { version?: unknown };
    return typeof manifest.version === "string" ? manifest.version : null;
  } catch {
    return null;
  }
}
