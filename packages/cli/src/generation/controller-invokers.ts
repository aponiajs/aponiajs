import { GENERATED_INVOKER_STAGE_ORDER } from "@aponiajs/compiler";
import type {
  AnalyzedController,
  AnalyzedRoute,
  AnalyzedRouteParameter,
} from "../interfaces/controller-routes.interface.ts";
import type {
  ControllerImportSpecifiers,
  ControllerInvokerProvenance,
  DeclinedControllerHandler,
  EmittedControllerInvokers,
  EmittableRouteParameter,
} from "../interfaces/controller-invokers.interface.ts";

/**
 * The package a class token is named by.
 *
 * A generated module imports the type rather than restating the shape, exactly
 * as the descriptor emitter names the helpers it calls from the package that
 * declares them. The application already depends on `@aponiajs/common` for its
 * decorators, so this adds no dependency a generated project does not have.
 */
const aponiaModuleSpecifier = "@aponiajs/common";

/**
 * Emits a module whose route invokers are literal source.
 *
 * The runtime otherwise builds each invoker with `new Function` and infers a
 * handler's bindings from its source. Generating them at build time removes
 * both from the request path.
 *
 * The emitter covers what it can prove and declines the rest rather than
 * emitting something it cannot type: every declined handler stays on the
 * runtime's existing compile path, so a partially generated application is a
 * supported state, not a broken one.
 *
 * `provenance` names the release and Elysia the module was built against. The
 * platform refuses an artifact whose framework version is not the one running,
 * so this travels with the invokers rather than being left to the application to
 * keep in step.
 *
 * Generated-invoker contract. Each emitted invoker is the handler stage of
 * the single-pass pipeline (`packages/core/src/routing/single-pass-pipeline.ts`):
 * one context argument, the stages in `generatedInvokerStageOrder`
 * (`match` → `guard` → `decode` → `handler` → `serialize`), a direct
 * `handler.call(instance)` for a zero-argument handler, and no reflection
 * metadata read in the hot path. The invoker itself performs no guard and no
 * decode: the platform runs the guards before the decode, and the decode
 * before the invoker, so a guard refusal never pays the parse/validate cost
 * and never learns the schema through a `422`. The invoker is the handler
 * stage only — it receives the already-decoded context and calls the handler
 * with the arguments the route declares — which is what keeps one artifact
 * consumable on every platform: Elysia runs its hooks around it, and the
 * shared core bootstrap (Hono, H3, Node, Deno, Cloudflare) runs the
 * single-pass pipeline around it. `checkGeneratedInvokerContract` in `@aponiajs/compiler` proves
 * the stage order the module states and the absence of reflection reads;
 * guard-before-decode is proven by booting the generated invokers, never by
 * reading their text.
 */
export function emitControllerInvokers(
  controllers: readonly AnalyzedController[],
  imports: ControllerImportSpecifiers,
  provenance: ControllerInvokerProvenance,
): EmittedControllerInvokers {
  const declined: DeclinedControllerHandler[] = [];
  const emitted: RenderedController[] = [];

  for (const controller of controllers) {
    const specifier = imports[controller.className];
    if (specifier === undefined) {
      for (const route of controller.routes) {
        declined.push(
          decline(controller, route, "no import specifier was supplied for the controller class"),
        );
      }
      continue;
    }

    const handlers = new Map<string, AnalyzedRoute>();
    for (const route of controller.routes) {
      if (!handlers.has(route.methodName)) {
        handlers.set(route.methodName, route);
      }
    }

    const bodies: string[] = [];
    for (const [methodName, route] of handlers) {
      const reason = declineReason(route);
      if (reason !== undefined) {
        declined.push(decline(controller, route, reason));
        continue;
      }

      bodies.push(renderHandler(controller, methodName, route));
    }

    emitted.push({
      controller,
      specifier,
      source: renderController(controller, bodies),
    });
  }

  const withHandlers = emitted.filter((entry) => entry.source.length > 0);
  return Object.freeze({
    source: withHandlers.length === 0 ? undefined : renderModule(withHandlers, provenance),
    declined: Object.freeze(declined),
  });
}

/**
 * Why a handler cannot be generated for, or `undefined` when it can.
 *
 * A handler with no decorated parameter is declined because the runtime's rule
 * for an undecorated handler — one declared parameter receives the whole
 * context — is decided while mounting, from decorator metadata and the
 * handler's own source. Source analysis cannot reproduce that decision, and
 * guessing wrong would silently change what a handler receives.
 *
 * A handler that takes the whole context through `@Context()` is declined
 * for the same reason: the invoker's parameter would have to be the
 * application's context type, which this package cannot name. A `@Context()`
 * that names one property is emittable: the read is `context["property"]`,
 * which the runtime already performs for a property-scoped context binding.
 */
function declineReason(route: AnalyzedRoute): string | undefined {
  if (route.parameters.length > 0) {
    const wholeContext = route.parameters.some(
      (parameter) => parameter.kind === "context" && parameter.property === undefined,
    );
    return wholeContext
      ? "the handler takes the whole context through a decorator, whose type this package cannot name"
      : undefined;
  }

  if (!route.declaresParameters && route.usesArgumentsObject) {
    return "the handler declares no parameter but reads `arguments`, so the runtime decides what it receives";
  }

  return undefined;
}

function decline(
  controller: AnalyzedController,
  route: AnalyzedRoute,
  reason: string,
): DeclinedControllerHandler {
  return Object.freeze({
    controller: controller.className,
    method: route.methodName,
    reason,
  });
}

function renderController(controller: AnalyzedController, bodies: readonly string[]): string {
  if (bodies.length === 0) {
    return "";
  }

  return [
    `  [`,
    `    ${controller.className},`,
    `    (instance: ${controller.className}) =>`,
    `      new Map<string | symbol, RouteInvoker>([`,
    bodies.join(handlerSeparator),
    `      ]),`,
    `  ],`,
  ].join("\n");
}

/** Each rendered handler already ends with its own separator. */
const handlerSeparator = "\n";

function renderHandler(
  controller: AnalyzedController,
  methodName: string,
  route: AnalyzedRoute,
): string {
  const { contextParameter, argumentList } = renderCall(controller, methodName, route);

  return [
    `        [`,
    `          ${JSON.stringify(methodName)},`,
    `          ${contextParameter} => {`,
    `            const result = instance.${methodName}(${argumentList});`,
    `            return result;`,
    `          },`,
    `        ],`,
  ].join("\n");
}

/**
 * The invoker's parameter and the arguments the handler receives.
 *
 * A handler with no decorated parameter takes either the whole context or
 * nothing, and which one is the runtime's rule: a handler that declares a
 * parameter receives the context. Reproducing it here is what lets the emitter
 * cover the ordinary `findAll(): Item[]` shape instead of leaving it to be
 * compiled, and `declaresParameters` is the analysis reporting the one fact
 * that decision needs.
 */
function renderCall(
  controller: AnalyzedController,
  methodName: string,
  route: AnalyzedRoute,
): { readonly contextParameter: string; readonly argumentList: string } {
  if (route.parameters.length === 0) {
    const firstParameter = `Parameters<${controller.className}[${JSON.stringify(methodName)}]>[0]`;

    return route.declaresParameters
      ? { contextParameter: `(context: ${firstParameter})`, argumentList: "context" }
      : { contextParameter: "()", argumentList: "" };
  }

  const parameters = route.parameters as readonly EmittableRouteParameter[];

  return {
    contextParameter: `(context: ${renderContextType(controller.className, methodName, parameters)})`,
    argumentList: renderArguments(controller.className, methodName, parameters),
  };
}

/**
 * The invoker's context parameter, built from the application's own parameter
 * annotations. `Parameters<Controller["method"]>[index]` is resolved by the
 * type checker rather than by source text, so aliases, unions, and generics
 * follow for free and no cast is needed.
 */
function renderContextType(
  className: string,
  methodName: string,
  parameters: readonly EmittableRouteParameter[],
): string {
  const fields = parameters.flatMap((parameter) => {
    const value = `Parameters<${className}[${JSON.stringify(methodName)}]>[${parameter.index}]`;
    if (parameter.kind === "context") {
      // A property-scoped context read is `context["property"]`, off the
      // context itself rather than a `context` field of it, so it contributes
      // no named field; the index signature below types the read.
      return [];
    }
    if (parameter.property === undefined) {
      return [`readonly ${parameter.kind}: ${value}`];
    }
    if (parameter.kind === "cookie") {
      return [`readonly ${parameter.kind}: Readonly<Record<string, { readonly value: ${value} }>>`];
    }

    return [`readonly ${parameter.kind}: Readonly<Record<string, ${value}>>`];
  });
  if (parameters.some((parameter) => parameter.kind === "context")) {
    // One index signature, however many context properties the handler reads:
    // the value each read produces is asserted to the annotation the
    // application wrote, so the signature only has to let the read type-check.
    fields.push("readonly [key: string]: unknown");
  }

  return `{ ${fields.join("; ")} }`;
}

/**
 * The arguments the handler receives, one per declared parameter.
 *
 * Every argument is asserted to the type the application annotated that
 * parameter with. Two of the readings a compiled invoker produces cannot be
 * typed as what the annotation declares: a property read is guarded against a
 * context field that is not an object, which leaves `undefined` in the
 * alternative, and a parameter no decorator named is passed `undefined`. Both
 * are what the platform's own binding passes, so the annotation is the
 * application's promise about its own handler rather than something this
 * emitter can prove — which is exactly why the assertion is written here, once,
 * instead of the annotation being narrowed to match.
 */
function renderArguments(
  className: string,
  methodName: string,
  parameters: readonly EmittableRouteParameter[],
): string {
  const parameterType = (index: number): string =>
    `Parameters<${className}[${JSON.stringify(methodName)}]>[${index}]`;
  const highestIndex = parameters.reduce(
    (highest, parameter) => Math.max(highest, parameter.index),
    -1,
  );
  const arguments_ = Array.from(
    { length: highestIndex + 1 },
    (_argument, index) => `undefined as ${parameterType(index)}`,
  );
  for (const parameter of parameters) {
    arguments_[parameter.index] =
      `(${parameterExpression(parameter)}) as ${parameterType(parameter.index)}`;
  }

  return arguments_.join(", ");
}

/**
 * Mirrors `parameterExpression` in
 * `packages/platform-elysia/src/routing/route-compiler.ts`. A generated read has
 * to produce the same value the compiled one does, including the optional
 * cookie guard, so the two paths stay interchangeable.
 */
function parameterExpression(parameter: AnalyzedRouteParameter): string {
  const source = contextSource(parameter);
  if (parameter.property === undefined) {
    return source;
  }

  const property = JSON.stringify(parameter.property);
  const value = `${source}[${property}]`;
  const selected = parameter.kind === "cookie" ? `${value}?.value` : value;

  return `(typeof ${source}==="object"&&${source}!==null?${selected}:undefined)`;
}

function contextSource(parameter: AnalyzedRouteParameter): string {
  switch (parameter.kind) {
    case "context":
      // Mirrors the runtime: a property-scoped `@Context()` reads the property
      // off the context itself, not off a `context` field of it.
      return "context";
    case "set":
      return "context.set";
    case "request":
      return "context.request";
    default:
      return `context.${parameter.kind}`;
  }
}

interface RenderedController {
  readonly controller: AnalyzedController;
  readonly specifier: string;
  readonly source: string;
}

function renderModule(
  entries: readonly RenderedController[],
  provenance: ControllerInvokerProvenance,
): string {
  // A value import, not `import type`: the controller class is the map's key at
  // runtime, and the analysis is only safe because the same class is the one the
  // application registers.
  const imports = entries
    .map(
      (entry) =>
        `import { ${entry.controller.className} } from ${JSON.stringify(entry.specifier)};`,
    )
    .join("\n");
  const body = entries.map((entry) => entry.source).join("\n");

  return [
    "// Generated by @aponiajs/cli. Do not edit.",
    // The map's key is a class constructor, and the platform names that shape.
    // A type import, so a generated module adds no runtime dependency it did
    // not already have: the application imports `@aponiajs/common` for its own
    // decorators.
    `import type { ClassToken } from ${JSON.stringify(aponiaModuleSpecifier)};`,
    imports,
    "",
    "type RouteInvoker = (context: never) => unknown;",
    "",
    "/**",
    " * The pipeline stages, in the order every invoker runs them: the host",
    " * router matches, then the platform runs the guards, then the decode,",
    " * then this module's invoker as the handler stage, then the serializer.",
    " * A guard refusal answers before any decode runs.",
    " */",
    "export const generatedInvokerStageOrder = Object.freeze([",
    ...GENERATED_INVOKER_STAGE_ORDER.map((stage) => `  ${JSON.stringify(stage)},`),
    "]);",
    "",
    "/**",
    " * Route invokers the runtime uses instead of compiling its own. A handler",
    " * with no entry here is compiled as usual.",
    " */",
    "const controllerInvokers = new Map<",
    "  ClassToken<unknown>,",
    "  (instance: never) => ReadonlyMap<string | symbol, RouteInvoker>",
    ">([",
    body,
    "]);",
    "",
    "/**",
    " * What the platform consumes. An artifact from another AponiaJS release is",
    " * refused whole and every route is compiled from decorator metadata instead.",
    " * A file from this release is adopted as it is, so a handler it does not cover",
    " * falls back to that same compiled binding.",
    " *",
    " * `elysia` is the version this file was generated against, or `null` when",
    " * `aponia build` could not resolve an installed one. It is reported with the",
    " * refusal so a mismatch names both sides.",
    " */",
    "export const controllerInvokerArtifact = Object.freeze({",
    `  framework: ${JSON.stringify(provenance.framework)},`,
    `  elysia: ${JSON.stringify(provenance.elysia)},`,
    "  invokers: controllerInvokers,",
    "});",
    "",
  ].join("\n");
}
