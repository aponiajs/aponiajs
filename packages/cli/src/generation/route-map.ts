import { isAbsolute } from "node:path";
import { toImportPath } from "./project-configuration.ts";
import { parseSourceExpression, readExpressionImports } from "./source-imports.ts";
import type { DescriptorSourceFile } from "../interfaces/descriptor-emitter.interface.ts";
import type {
  AnalyzedController,
  AnalyzedRoute,
} from "../interfaces/controller-routes.interface.ts";
import type {
  DeclinedRouteMapController,
  EmittedRouteMap,
  RouteMapProvenance,
} from "../interfaces/route-map.interface.ts";
import type { SourceImport } from "../interfaces/source-imports.interface.ts";

/**
 * The file a build writes, relative to the configured source root. It is a
 * fixed name so an application can import its route map without configuration,
 * the same way it imports its descriptor module.
 */
export const routeMapModuleFileName = "routes.generated.ts";

/**
 * The name the generated module exports its record of routes under. It is
 * reserved for the same reason the descriptor module's artifact name is: a
 * schema expression reading a name the generated file binds itself cannot be
 * imported under it.
 */
const routeMapArtifactName = "routeMapArtifact";

/** One controller the emitter rendered, with the routes it contributes. */
interface ControllerPlan {
  readonly controller: string;
  readonly file: string;
  readonly routes: readonly string[];
  readonly references: readonly SourceImport[];
}

type PlanEmission =
  | { readonly kind: "source"; readonly plan: ControllerPlan }
  | { readonly kind: "declined"; readonly reason: string };

type ExpressionEmission =
  | {
      readonly kind: "source";
      readonly source: string;
      readonly references: readonly SourceImport[];
    }
  | { readonly kind: "declined"; readonly reason: string };

/**
 * Lowers every controller the analysis read into the route map a typed client
 * imports.
 *
 * A controller is emitted whole or not at all, the same rule the descriptor
 * emitter applies to a module: one route whose schema the build cannot copy
 * would leave the map naming a route the client cannot type, so the whole
 * controller is declined and the freshness check excuses exactly those
 * controllers. The map itself is descriptive — it never runs a route — so an
 * unreadable enhancer does not decline one: the server still runs the
 * decorated route with its guards, and the wire contract the map states is
 * unchanged by them.
 *
 * @param files - One entry per source file, with the names it can read and the
 * controllers it declares.
 * @param generatedFile - The absolute path the map is written to, which
 * relative imports are resolved against.
 * @param provenance - The framework release the map was built by.
 * @returns The generated source, which is always present, and the controllers
 * it could not lower.
 */
export function emitRouteMap(
  files: readonly DescriptorSourceFile[],
  generatedFile: string,
  provenance: RouteMapProvenance,
): EmittedRouteMap {
  const declined: DeclinedRouteMapController[] = [];
  const plans: ControllerPlan[] = [];
  for (const file of files) {
    for (const controller of file.controllers) {
      const rendered = renderController(controller, file, generatedFile);
      if (rendered.kind === "declined") {
        declined.push(
          Object.freeze({
            kind: "controller",
            controller: controller.className,
            file: file.file,
            reason: rendered.reason,
          }),
        );
        continue;
      }
      plans.push(rendered.plan);
    }
  }

  const kept = pruneAmbiguousNames(plans, declined);
  return Object.freeze({
    source: renderRouteMapFile(kept, declined, provenance),
    declined: Object.freeze(declined),
  });
}

function renderController(
  controller: AnalyzedController,
  file: DescriptorSourceFile,
  generatedFile: string,
): PlanEmission {
  if (controller.routes.length === 0) {
    return {
      kind: "declined",
      reason: `Controller "${controller.className}" declares no routes, so a route map has nothing to name for it.`,
    };
  }

  const routes: string[] = [];
  const references: SourceImport[] = [];
  for (const route of controller.routes) {
    const rendered = renderRoute(route, controller, file, generatedFile);
    if (rendered.kind === "declined") {
      return rendered;
    }
    routes.push(rendered.source);
    references.push(...rendered.references);
  }

  return {
    kind: "source",
    plan: Object.freeze({
      controller: controller.className,
      file: file.file,
      routes: Object.freeze(routes),
      references: Object.freeze(references),
    }),
  };
}

function renderRoute(
  route: AnalyzedRoute,
  controller: AnalyzedController,
  file: DescriptorSourceFile,
  generatedFile: string,
): ExpressionEmission {
  if (route.unreadable !== undefined) {
    return { kind: "declined", reason: route.unreadable };
  }

  const schemaReason = route.schema?.unreadable;
  if (schemaReason !== undefined) {
    return { kind: "declined", reason: schemaReason };
  }

  // The handler is a label only: the client never looks a handler up by it, so
  // a computed property key the descriptor emitter cannot bind is still a
  // name the map can record. The method name is written exactly as the
  // analysis read it.
  const fields: string[] = [
    `method: ${JSON.stringify(route.method)},`,
    `path: ${JSON.stringify(joinRoutePath(controller.path, route.path))},`,
    `controller: ${JSON.stringify(controller.className)},`,
    `handler: ${JSON.stringify(route.methodName)},`,
  ];
  const references: SourceImport[] = [];

  if (route.schema !== undefined) {
    for (const slot of route.schema.slots) {
      if (slot.unreadable !== undefined) {
        return { kind: "declined", reason: slot.unreadable };
      }
      const rendered = renderSlotExpression(
        slot.expression,
        file,
        generatedFile,
        `${description(controller, route, file.file)}'s "${slot.slot}" schema`,
      );
      if (rendered.kind === "declined") {
        return rendered;
      }
      references.push(...rendered.references);
      fields.push(`${slot.slot}: ${rendered.source},`);
    }
  }

  return {
    kind: "source",
    // `as const` inside the freeze call is what keeps the entry's literals
    // literal: `Object.freeze` alone widens `method: "GET"` to `string`, and
    // the outer `as const` cannot recover a literal a call already widened.
    // The client folds the routes tuple into its treaty type, so a widened
    // method or path would leave it with no route to call.
    source: ["Object.freeze({", ...indentLines(fields, 1), "} as const)"].join("\n"),
    references: Object.freeze(references),
  };
}

/**
 * Copies one schema slot verbatim, the way the descriptor emitter copies a
 * slot the runtime hands to the platform unchanged: a validation model class
 * by its class name, an inline `t.Object({ ... })` by its own text, and a
 * status-specific response map by the object literal that declares it. The
 * client reads the value back through `InferValidatorOutput`, which recovers
 * a model class's instance fields as well as a raw validator's output, so no
 * substitution is needed here — the model read the descriptor emitter performs
 * is the runtime's, and the map only ever types the value.
 */
function renderSlotExpression(
  expression: string,
  file: DescriptorSourceFile,
  generatedFile: string,
  description: string,
): ExpressionEmission {
  const reading = readExpressionImports(
    parseSourceExpression(expression),
    file.imports,
    description,
  );
  if (reading.unreadable !== undefined) {
    return { kind: "declined", reason: reading.unreadable };
  }

  return {
    kind: "source",
    source: expression,
    references: Object.freeze(
      reading.references.map((reference) => resolveReference(reference, generatedFile)),
    ),
  };
}

/**
 * Drops every controller needing a name two different declarations both claim,
 * or the name the generated file binds itself.
 *
 * A name bound two ways cannot be imported into one file, so the controllers
 * that need it are declined rather than guessed at — the same rule the
 * descriptor emitter applies to a module. A controller that needs
 * `routeMapArtifact` is declined for the same reason: the generated file binds
 * that name to the artifact it exports.
 */
function pruneAmbiguousNames(
  plans: readonly ControllerPlan[],
  declined: DeclinedRouteMapController[],
): readonly ControllerPlan[] {
  const byName = new Map<string, SourceImport[]>();
  for (const plan of plans) {
    for (const reference of plan.references) {
      const known = byName.get(reference.name);
      if (known === undefined) {
        byName.set(reference.name, [reference]);
      } else if (!known.some((entry) => sameImport(entry, reference))) {
        known.push(reference);
      }
    }
  }

  const ambiguous = new Set(
    [...byName]
      .filter(([name, entries]) => entries.length > 1 || name === routeMapArtifactName)
      .map(([name]) => name),
  );
  if (ambiguous.size === 0) {
    return plans;
  }

  const kept: ControllerPlan[] = [];
  for (const plan of plans) {
    const conflict = plan.references.find((reference) => ambiguous.has(reference.name));
    if (conflict === undefined) {
      kept.push(plan);
      continue;
    }
    declined.push(
      Object.freeze({
        kind: "controller",
        controller: plan.controller,
        file: plan.file,
        reason:
          conflict.name === routeMapArtifactName
            ? `it needs the name "${conflict.name}", which the generated route map binds to its own artifact`
            : `it needs the name "${conflict.name}", which two different declarations claim, and a generated module addresses each by that name`,
      }),
    );
  }
  return Object.freeze(kept);
}

/**
 * Joins a controller prefix and a route path into the path the application
 * serves, with a leading slash. Either part may be empty, and a route path may
 * carry its own leading slash; the join is over segments, so both spellings
 * land on the same path.
 */
function joinRoutePath(prefix: string, path: string): string {
  const parts = [prefix, path].flatMap((part) => part.split("/")).filter((part) => part.length > 0);
  return `/${parts.join("/")}`;
}

/** Renders the whole generated file: its imports, its routes, and its declines. */
function renderRouteMapFile(
  plans: readonly ControllerPlan[],
  declined: readonly DeclinedRouteMapController[],
  provenance: RouteMapProvenance,
): string {
  const references: SourceImport[] = [];
  for (const plan of plans) {
    for (const reference of plan.references) {
      if (!references.some((known) => sameImport(known, reference))) {
        references.push(reference);
      }
    }
  }

  const lines: string[] = [
    "// Generated by @aponiajs/cli. Do not edit.",
    ...references.map((reference) => renderReferenceImport(reference)),
    "",
    "/**",
    " * The routes `aponia build` lowered from the application's controllers,",
    " * with the schema values a typed client reads back.",
    " *",
    " * `framework` is the release this file was built by. A client refuses a",
    " * map from another release, and refuses one whose routes do not match the",
    " * routes the application serves, so a stale artifact fails loudly at boot",
    " * instead of answering a client's calls with the platform's 404. Run",
    " * `aponia build` again after the routes change.",
    " *",
    " * `declined` names the controllers the build could not lower, and why. A",
    " * declined controller keeps answering through the application's own routes;",
    " * the map simply cannot name it, and the freshness check excuses exactly",
    " * those controllers.",
    " *",
    " * The map is a plain value: it imports no client helper, so an application",
    " * that never uses the client carries no client dependency for having one.",
    " */",
    `export const ${routeMapArtifactName} = Object.freeze({`,
    `  framework: ${JSON.stringify(provenance.framework)},`,
    "  routes: Object.freeze([",
    ...plans.flatMap((plan) => plan.routes.flatMap((route) => commaTerminated(route, 2))),
    "  ] as const),",
    "  declined: Object.freeze([",
    ...declined.map(
      (decline) =>
        `    Object.freeze({ controller: ${JSON.stringify(decline.controller)}, reason: ${JSON.stringify(decline.reason)} } as const),`,
    ),
    "  ] as const),",
    "});",
    "",
  ];

  return lines.join("\n");
}

/**
 * Resolves one name for the file it will be written into.
 *
 * A relative specifier was already resolved against the file it was written in,
 * because that file's directory is the only place it means anything; from there
 * it is written relative to the generated file. A bare specifier is the
 * toolchain's to resolve and is kept as written. This is the descriptor
 * emitter's rule, repeated here because that file's copy is private to it;
 * keep the two in step by hand.
 */
function resolveReference(reference: SourceImport, generatedFile: string): SourceImport {
  return Object.freeze({
    name: reference.name,
    exportedName: reference.exportedName,
    specifier: isAbsolute(reference.specifier)
      ? toImportPath(generatedFile, reference.specifier)
      : reference.specifier,
    form: reference.form,
    kind: reference.kind,
  });
}

/**
 * Renders one import line. The shape is the descriptor emitter's, repeated
 * here for the same reason as `resolveReference` above.
 */
function renderReferenceImport(reference: SourceImport): string {
  const specifier = JSON.stringify(reference.specifier);
  const typeOnly = reference.kind === "type" ? " type" : "";
  if (reference.form === "namespace") {
    return `import${typeOnly} * as ${reference.name} from ${specifier};`;
  }
  if (reference.form === "default") {
    return `import${typeOnly} ${reference.name} from ${specifier};`;
  }

  const imported =
    reference.name === reference.exportedName
      ? reference.name
      : `${reference.exportedName} as ${reference.name}`;
  return `import${typeOnly} { ${imported} } from ${specifier};`;
}

function sameImport(left: SourceImport, right: SourceImport): boolean {
  return (
    left.name === right.name &&
    left.exportedName === right.exportedName &&
    left.specifier === right.specifier &&
    left.form === right.form &&
    left.kind === right.kind
  );
}

/** Terminates a possibly multi-line entry with a comma on its last line. */
function commaTerminated(entry: string, level: number): readonly string[] {
  const lines = entry.split("\n");
  const prefixed = indentLines(lines, level);
  return prefixed.map((line, index) => `${line}${index === lines.length - 1 ? "," : ""}`);
}

function indentLines(lines: readonly string[], level: number): readonly string[] {
  const prefix = "  ".repeat(level);
  return lines.map((line) => (line.length === 0 ? line : `${prefix}${line}`));
}

function description(controller: AnalyzedController, route: AnalyzedRoute, file: string): string {
  return `@${route.method} ${controller.className}.${route.methodName} in ${file}`;
}
