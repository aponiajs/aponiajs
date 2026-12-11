/**
 * The generated-invoker contract, as build-time code can check it.
 *
 * A generated invoker is one function per route, produced by `aponia build`
 * and executed by the single-pass pipeline. The full contract lives in
 * `packages/core/src/routing/single-pass-pipeline.ts` (the `GeneratedInvoker`
 * type and its nine MUST rules: one `PlatformRouteContext` argument, a
 * `Response` or `Promise<Response>` return, the stage order below, guard
 * refusal with the frozen `403` Problem Details response without running
 * decode, compiled validators called directly, the `interceptBefore`
 * short-circuit, zero `Reflect.getMetadata` calls in the hot path, a
 * synchronous return when every stage is synchronous, and failures
 * propagating to the route's filters). This module states the part of that
 * contract a generated module's source text can prove:
 *
 * - the module states the stage order, frozen, in declaration order;
 * - no invoker reads reflection metadata in the hot path;
 * - a zero-argument handler is a direct `handler.call(instance)` fast path.
 *
 * The rest of the contract — guard before decode at runtime, the
 * short-circuit, the synchronous return — is proven by booting the generated
 * invokers, not by reading their text; see
 * `packages/cli/src/generation/controller-invokers.spec.ts` and the
 * strict-codegen example tests. A checker that claimed the text proved the
 * runtime order would be lying.
 *
 * NestJS runs the same stages through its `ExternalContextCreator` and
 * `GuardsContextCreator` (see https://docs.nestjs.com/guards and
 * https://docs.nestjs.com/interceptors): guards first, then pipes and the
 * handler, with interceptors wrapping the call. AponiaJS keeps that order
 * and adds guard-before-decode and the `interceptBefore` short-circuit.
 */

/**
 * The pipeline stages, in the order every invoker runs them.
 *
 * This mirrors `SINGLE_PASS_STAGE_ORDER` in
 * `packages/core/src/routing/single-pass-pipeline.ts`; the two are kept in
 * step by hand, the same way the CLI keeps its restated unions in step with
 * `@aponiajs/common`. The emitter writes this order into every generated
 * invoker module as `generatedInvokerStageOrder`, so a generated module
 * states the order its invokers run in.
 */
export const GENERATED_INVOKER_STAGE_ORDER = Object.freeze([
  "match",
  "guard",
  "decode",
  "handler",
  "serialize",
] as const);

/** One stage of {@link GENERATED_INVOKER_STAGE_ORDER}. */
export type GeneratedInvokerStage = (typeof GENERATED_INVOKER_STAGE_ORDER)[number];

/** Why a generated invoker module fails the contract check. */
export type GeneratedInvokerContractFindingCode =
  /** The module states no frozen `generatedInvokerStageOrder` export. */
  | "INVOKER_STAGE_ORDER_MISSING"
  /** The stated stage order is not `match, guard, decode, handler, serialize`. */
  | "INVOKER_STAGE_ORDER_WRONG"
  /** An invoker reads reflection metadata in the hot path. */
  | "INVOKER_REFLECTION";

/** One contract failure in a generated invoker module's source. */
export interface GeneratedInvokerContractFinding {
  /** Which check failed. */
  readonly code: GeneratedInvokerContractFindingCode;
  /** What the module must change, in the module's own terms. */
  readonly message: string;
}

/**
 * Checks the part of the generated-invoker contract a module's source text
 * can prove.
 *
 * The stage order is read from the module's own frozen
 * `generatedInvokerStageOrder` export, so an emitter that reorders or drops
 * a stage fails here rather than silently emitting an invoker that runs the
 * pipeline out of order. Reflection is read as the literal
 * `Reflect.getMetadata` call: a generated invoker must close over
 * boot-compiled values, never read metadata per request.
 *
 * @param source - The generated module's source text.
 * @returns The frozen findings, empty when the module states the contract.
 */
export function checkGeneratedInvokerContract(
  source: string,
): readonly GeneratedInvokerContractFinding[] {
  const findings: GeneratedInvokerContractFinding[] = [];
  const order = readStageOrder(source);
  if (order === undefined) {
    findings.push(
      Object.freeze({
        code: "INVOKER_STAGE_ORDER_MISSING",
        message:
          "The generated invoker module states no frozen `generatedInvokerStageOrder` export.",
      } as const),
    );
  } else if (order !== GENERATED_INVOKER_STAGE_ORDER.join(",")) {
    findings.push(
      Object.freeze({
        code: "INVOKER_STAGE_ORDER_WRONG",
        message: `The generated invoker module states the stage order "${order}", not "match,guard,decode,handler,serialize".`,
      } as const),
    );
  }
  if (source.includes("Reflect.getMetadata")) {
    findings.push(
      Object.freeze({
        code: "INVOKER_REFLECTION",
        message:
          "A generated invoker reads `Reflect.getMetadata` in the hot path; all metadata is read at boot.",
      } as const),
    );
  }
  return Object.freeze(findings);
}

/**
 * Reads the stage order a generated module states, or `undefined` when it
 * states none.
 *
 * The emitter writes the order as one frozen array literal, so the read is an
 * explicit parse over that shape rather than a regular expression: the
 * expression this replaced backtracked super-linearly on a module that opens
 * the frozen array and then runs many spaces before any closing bracket —
 * measured at about 22 seconds for 5,000 spaces — because the lazy capture
 * and the surrounding `\s*` retried every split of the space run. The parse
 * below reads each character once: it finds the
 * `generatedInvokerStageOrder` marker, skips whitespace, expects `=` and
 * `Object.freeze([`, and reads the stage names up to the first `]`. A marker
 * that is not followed by that shape is skipped, so a later marker still
 * reads — the same first-match behavior the expression had.
 */
function readStageOrder(source: string): string | undefined {
  const marker = "generatedInvokerStageOrder";
  let from = 0;
  for (;;) {
    const at = source.indexOf(marker, from);
    if (at === -1) {
      return undefined;
    }
    const stages = readStageOrderAt(source, at + marker.length);
    if (stages !== null) {
      return stages.length === 0 ? undefined : stages.join(",");
    }
    from = at + 1;
  }
}

/**
 * Reads the stage list after one `generatedInvokerStageOrder` occurrence, or
 * `null` when this occurrence is not followed by the frozen-array shape.
 *
 * A freeze with no closing bracket anywhere after it reads as an empty list
 * rather than `null`: no later occurrence can complete the shape either,
 * because a match needs a `]` after it, so the read ends here with no order
 * stated — the same answer the expression gave for that input.
 */
function readStageOrderAt(source: string, index: number): readonly string[] | null {
  let at = skipWhitespace(source, index);
  if (source[at] !== "=") {
    return null;
  }
  at = skipWhitespace(source, at + 1);
  const freeze = "Object.freeze([";
  if (!source.startsWith(freeze, at)) {
    return null;
  }
  const open = at + freeze.length;
  const close = source.indexOf("]", open);
  if (close === -1) {
    return [];
  }
  return readStageNames(source.slice(open, close));
}

/** Reads the double-quoted stage names inside one frozen-array literal. */
function readStageNames(inner: string): readonly string[] {
  return [...inner.matchAll(/"([^"]+)"/g)].map((stage) => stage[1] ?? "");
}

/** Skips whitespace from `index`, one character at a time. */
function skipWhitespace(source: string, index: number): number {
  let at = index;
  // A single-character test, never a quantified pattern: there is nothing to
  // backtrack, so this stays linear no matter how long the whitespace run is.
  while (at < source.length && /\s/.test(source[at]!)) {
    at += 1;
  }
  return at;
}
