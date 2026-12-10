import {
  HttpError,
  rememberMatchedRoute,
  type HttpKernelOptions,
  type MountedRoute,
  type PlatformRouteContext,
} from "@aponiajs/common";
import { extractForbiddenResponse } from "../enhancers/enhancer-pipeline.ts";
import { StaticRouteExecutionContext } from "../enhancers/static-execution-context.ts";
import { buildCompiledArguments, compileParameterPlan } from "../kernel/parameter-binding.ts";
import {
  answerRouteFailure,
  applyCompiledRouteSettings,
  assertRouteHandlerCoverage,
  buildRouteResponse,
  compileRouteExecution,
  createRouteExecutionRuntime,
  decodeBodySlot,
  decodeSyncSchemaSlots,
  toEventStream,
  type CompiledRouteExecution,
  type RouteExecutionRuntime,
} from "./route-handler.ts";

/**
 * THE GENERATED-INVOKER CONTRACT.
 *
 * A generated invoker is one function per route, produced by `aponia build`
 * (Wave B codegen) and executed by the single-pass pipeline. Until codegen
 * lands, `compileSinglePassInvoker` below is the runtime invoker that conforms
 * to this contract, so the pipeline, the tests, and the benchmark measure the
 * contract itself rather than a placeholder. A generated invoker MUST:
 *
 * 1. Take exactly one {@link PlatformRouteContext} argument and return a
 *    `Response` — or a `Promise<Response>` when any stage is asynchronous.
 *    The context carries `request`, `path`, `body`, `query`, `params`,
 *    `headers`, `cookie`, `set`, `status`, `store`, `host`, and, when the host
 *    states one, `ip`, `server`, and `native`. No other argument is passed.
 * 2. Run the stages in {@link SINGLE_PASS_STAGE_ORDER}: `match` (the host
 *    router, outside the invoker) → `guard` → `decode`/`validate` → `handler`
 *    → `serialize`. No stage is reordered, repeated, or skipped, except for
 *    the short-circuit in rule 5 and the `needsBody` decode in rule 6.
 * 3. Answer a guard refusal with the frozen `403` Problem Details response
 *    (`application/problem+json`, code `FORBIDDEN`) without running decode:
 *    a request that fails auth must not pay the parse/validate cost and must
 *    not learn the schema through a `422`.
 * 4. Call each boot-compiled validator directly, with no per-request slot
 *    lookup and no generic slot loop. Validators are compiled once at boot
 *    (`compileSlotValidator`); the invoker calls the compiled function.
 * 5. Short-circuit on `interceptBefore`: a settled return value other than
 *    `undefined` replaces the handler result. The remaining `interceptBefore`
 *    calls and the handler are skipped; `interceptAfter` still runs over the
 *    replacement value, in reverse declaration order, followed by the
 *    serializer, view, and response building — exactly as if the handler had
 *    returned that value. `undefined` means "continue", including an explicit
 *    `undefined` from an async `interceptBefore`.
 * 6. Decode the body before the guards only when a guard declares
 *    `needsBody: true` on itself. A guard that reads the validated body must
 *    state that dependency; every other guard runs on the raw context, where
 *    `body` is `undefined` until decode runs.
 * 7. Call no `Reflect.getMetadata` in the hot path. All metadata is read at
 *    boot; a request performs zero reflection calls.
 * 8. Stay synchronous when every stage is synchronous: no `Promise` is
 *    created on a route whose guards, validators, pipes, handler, and
 *    interceptors all return synchronously. An asynchronous stage switches
 *    the rest of the pipeline to a promise chain, never to a second pass.
 * 9. Let failures propagate as thrown values or rejected promises. The
 *    pipeline maps them through the route's filters and then to the default
 *    Problem Details mapping; an `HttpError` or `HttpException` keeps the
 *    status and body its thrower declared.
 *
 * NestJS runs the same stages through its `ExternalContextCreator` and
 * `GuardsContextCreator` (see https://docs.nestjs.com/guards and
 * https://docs.nestjs.com/interceptors): guards first, then pipes and the
 * handler, with interceptors wrapping the call. AponiaJS keeps that order and
 * adds the two v2 rules NestJS does not state — guard-before-decode (rule 3)
 * and the `interceptBefore` short-circuit (rule 5).
 */

/** The pipeline stages, in the order every invoker runs them. */
export const SINGLE_PASS_STAGE_ORDER = Object.freeze([
  "match",
  "guard",
  "decode",
  "handler",
  "serialize",
] as const);

/** One stage of {@link SINGLE_PASS_STAGE_ORDER}. */
export type SinglePassStage = (typeof SINGLE_PASS_STAGE_ORDER)[number];

/**
 * The context shape a generated invoker receives.
 *
 * It is the platform-neutral route context: the host builds it from its
 * native request, and the invoker reads exactly the slots the route declares.
 */
export type GeneratedInvokerContext = PlatformRouteContext;

/**
 * A generated invoker: one function per route, conforming to the contract
 * above. It answers one request with a `Response`, synchronously when every
 * stage is synchronous.
 */
export type GeneratedInvoker = (context: GeneratedInvokerContext) => Response | Promise<Response>;

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/**
 * Continues with `next` on the settled value, staying synchronous when the
 * value is not a promise. This is the one chaining primitive the pipeline
 * uses, which is what keeps a fully synchronous route off the promise path.
 */
function thenOr<T>(value: T | PromiseLike<T>, next: (settled: T) => unknown): unknown {
  return isPromiseLike(value) ? (value as PromiseLike<T>).then(next) : next(value as T);
}

/**
 * Whether a guard on this route reads the validated body.
 *
 * A guard states the dependency by carrying `needsBody: true` on itself; the
 * pipeline then decodes the body before the guards, for that route only. No
 * guard metadata type carries the flag yet, so the read is duck-typed and the
 * default — guard before decode — applies to every guard that stays silent.
 */
function hasBodyDependentGuard(mount: MountedRoute): boolean {
  for (let i = 0; i < mount.guards.length; i += 1) {
    if (
      (mount.guards[i] as unknown as { readonly needsBody?: unknown } | undefined)?.needsBody ===
      true
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Whether this route is a direct `handler.call(instance)`.
 *
 * A route with no guard, pipe, interceptor, filter, or validator — and no
 * body to decode, serializer, view, SSE stream, or request hook — needs no
 * pipeline at all. Route settings (status, headers, deprecation) are
 * precompiled and still applied; they cost a loop over a frozen list, not a
 * pipeline. Anything else takes the general staged path.
 */
function isZeroArgFastPath(
  mount: MountedRoute,
  compiled: CompiledRouteExecution,
  runtime: RouteExecutionRuntime,
): boolean {
  if (
    mount.resolveInstance !== undefined ||
    mount.guards.length > 0 ||
    mount.interceptors.length > 0 ||
    mount.filters.length > 0 ||
    compiled.compiledArgPlan?.mode !== "none" ||
    compiled.hasBodyDecoding ||
    compiled.hasSchemaSlots ||
    mount.route.serializer !== undefined ||
    mount.route.view !== undefined ||
    mount.route.sse === true ||
    runtime.requestHooks.length > 0
  ) {
    return false;
  }
  const handler = (mount.instance as Record<PropertyKey, unknown> | undefined)?.[
    mount.route.propertyKey
  ];
  return typeof handler === "function";
}

/**
 * Creates the single-pass handler one mounted route runs on a platform's own
 * router.
 *
 * This is the new kernel's route handler, built next to the old
 * `createRouteHandler`: same `MountedRoute` in, same `Response` out, same
 * enhancer, pipe, filter, serialization, view, and SSE semantics — but the
 * stages run in the single-pass order (guard before decode) and stay
 * synchronous whenever every stage is synchronous. The old handler is not
 * changed; a boot selects this one with the `singlePassPipeline` option.
 *
 * @param mount - The route the platform mounted.
 * @param options - The logger, state, pipes, and policies the boot resolved.
 * @returns A handler that answers one request with a `Response`.
 */
export function createSinglePassRouteHandler(
  mount: MountedRoute,
  options: HttpKernelOptions,
): GeneratedInvoker {
  assertRouteHandlerCoverage(mount);
  const runtime = createRouteExecutionRuntime(options);
  return compileSinglePassInvoker(mount, runtime);
}

/**
 * Compiles one route's runtime invoker against the generated-invoker
 * contract.
 *
 * The Wave B codegen track replaces this function with emitted code per
 * route; the signature and the stage order it implements are the contract
 * that emitted code must keep. Everything it closes over — the compiled
 * guards, validators, argument plan, and settings — is computed once here,
 * at boot, so a request performs no lookup and no reflection.
 *
 * @param mount - The route the invoker answers for.
 * @param runtime - What the pipeline runs with.
 * @returns The invoker for the route.
 */
export function compileSinglePassInvoker(
  mount: MountedRoute,
  runtime: RouteExecutionRuntime,
): GeneratedInvoker {
  const compiled = compileRouteExecution(mount, runtime);
  const hasHooks = runtime.requestHooks.length > 0;
  const needsBodyFirst = compiled.hasBodyDecoding && hasBodyDependentGuard(mount);

  if (isZeroArgFastPath(mount, compiled, runtime)) {
    const instance = mount.instance;
    const handler = (instance as Record<PropertyKey, unknown>)[mount.route.propertyKey] as (
      ...arguments_: unknown[]
    ) => unknown;
    return (context: PlatformRouteContext): Response | Promise<Response> => {
      try {
        if (compiled.hasRouteSettings) {
          applyCompiledRouteSettings(mount.route, compiled, context);
        }
        const result = handler.call(instance);
        if (isPromiseLike(result)) {
          return (result as Promise<unknown>).then(
            (resolved) => buildRouteResponse(resolved, context),
            (error) => answerRouteFailure(error, mount, context, runtime),
          );
        }
        return buildRouteResponse(result, context);
      } catch (error) {
        return answerRouteFailure(error, mount, context, runtime);
      }
    };
  }

  return (context: PlatformRouteContext): Response | Promise<Response> => {
    if (hasHooks) {
      rememberMatchedRoute(context.request, mount.route.path);
    }
    try {
      const outcome = runSinglePassStages(mount, context, runtime, compiled, needsBodyFirst);
      if (isPromiseLike(outcome)) {
        return (outcome as Promise<Response>).then(undefined, (error) =>
          answerRouteFailure(error, mount, context, runtime),
        );
      }
      return outcome as Response;
    } catch (error) {
      return answerRouteFailure(error, mount, context, runtime);
    }
  };
}

/**
 * Runs one request through the single-pass stages.
 *
 * Each stage returns synchronously when it can and a promise only when it
 * must; `thenOr` is what keeps the chain synchronous end to end on a route
 * whose guards, validators, pipes, handler, and interceptors all return
 * synchronously. A failure at any stage propagates to the caller, which maps
 * it through the route's filters.
 */
function runSinglePassStages(
  mount: MountedRoute,
  context: PlatformRouteContext,
  runtime: RouteExecutionRuntime,
  compiled: CompiledRouteExecution,
  needsBodyFirst: boolean,
): Response | Promise<Response> {
  if (compiled.hasRouteSettings) {
    applyCompiledRouteSettings(mount.route, compiled, context);
  }

  // The instance resolves before the guards: a guard's execution context is
  // built from it. Resolving is a container lookup, not a decode, so it does
  // not leak the schema and does not pay parse cost.
  const instance = mount.resolveInstance?.(context) ?? mount.instance;
  const handler = (instance as Record<PropertyKey, unknown>)[mount.route.propertyKey] as
    | ((...arguments_: unknown[]) => unknown)
    | undefined;
  if (typeof handler !== "function") {
    throw new HttpError("Internal Server Error", {
      code: "INVALID_CONTROLLER",
      detail: `The handler "${String(mount.route.propertyKey)}" is missing from its controller.`,
    });
  }
  const baseExecContext =
    compiled.baseExecutionContext ??
    new StaticRouteExecutionContext(instance, handler, {
      method: mount.route.method,
      path: mount.route.path,
    });
  const executionContext = baseExecContext.fork(context);

  const runGuards = (): Response | Promise<Response | undefined> | undefined => {
    if (compiled.compiledGuardHook !== undefined) {
      const refusal = compiled.compiledGuardHook(context);
      return thenOr(refusal, (settled) =>
        settled !== undefined ? buildRouteResponse(settled, context) : undefined,
      ) as Response | Promise<Response | undefined> | undefined;
    }
    return runGuardLoop(mount, context, compiled, executionContext, 0);
  };

  const runGuardLoop = (
    guardMount: MountedRoute,
    guardContext: PlatformRouteContext,
    guardCompiled: CompiledRouteExecution,
    execContext: StaticRouteExecutionContext,
    index: number,
  ): Response | Promise<Response | undefined> | undefined => {
    for (let i = index; i < guardMount.guards.length; i += 1) {
      const allowed = guardMount.guards[i]!.canActivate(execContext);
      if (isPromiseLike(allowed)) {
        return (allowed as Promise<boolean>).then((ok) =>
          ok
            ? runGuardLoop(guardMount, guardContext, guardCompiled, execContext, i + 1)
            : buildRouteResponse(
                extractForbiddenResponse(guardContext, guardCompiled.forbiddenResponse),
                guardContext,
              ),
        );
      }
      if (!allowed) {
        return buildRouteResponse(
          extractForbiddenResponse(guardContext, guardCompiled.forbiddenResponse),
          guardContext,
        );
      }
    }
    return undefined;
  };

  const runDecode = (): void | Promise<void> => {
    if (!compiled.hasBodyDecoding && !compiled.hasSchemaSlots) {
      return undefined;
    }
    if (needsBodyFirst) {
      // The body is already decoded for the guards; only the slots remain.
      return decodeSyncSchemaSlots(context, compiled);
    }
    const body = compiled.hasBodyDecoding ? decodeBodySlot(context, runtime, compiled) : undefined;
    return thenOr(body, () => decodeSyncSchemaSlots(context, compiled)) as void | Promise<void>;
  };

  const runInterceptBefore = (index: number): unknown => {
    for (let i = index; i < mount.interceptors.length; i += 1) {
      const interceptor = mount.interceptors[i]!;
      if (interceptor.interceptBefore === undefined) {
        continue;
      }
      const before = interceptor.interceptBefore(executionContext);
      if (isPromiseLike(before)) {
        return (before as Promise<unknown>).then((settled) =>
          settled !== undefined ? settled : runInterceptBefore(i + 1),
        );
      }
      if (before !== undefined) {
        return before;
      }
    }
    return undefined;
  };

  const runArgsAndHandler = (): unknown => {
    const argPlan =
      compiled.compiledArgPlan ??
      compileParameterPlan(
        mount.route.parameters,
        mount.pipes,
        runtime.globalPipes,
        mount.route.declaredParameterCount,
        handler.length,
      );
    const rawArgs = buildCompiledArguments(argPlan, context);
    return thenOr(rawArgs, (args) => {
      const typedArgs = args as unknown[];
      return typedArgs.length === 0 ? handler.call(instance) : handler.call(instance, ...typedArgs);
    });
  };

  const runInterceptAfter = (index: number, value: unknown): unknown => {
    const afterInterceptors = compiled.reversedInterceptors;
    for (let i = index; i < afterInterceptors.length; i += 1) {
      const interceptor = afterInterceptors[i]!;
      if (interceptor.interceptAfter === undefined) {
        continue;
      }
      const after = interceptor.interceptAfter(executionContext, value);
      if (isPromiseLike(after)) {
        return (after as Promise<unknown>).then((settled) =>
          runInterceptAfter(i + 1, settled !== undefined ? settled : value),
        );
      }
      if (after !== undefined) {
        value = after;
      }
    }
    return value;
  };

  const finishValue = (value: unknown): Response | Promise<Response> => {
    const serialized =
      mount.route.serializer !== undefined
        ? thenOr(value, (current) => mount.route.serializer!(current, context))
        : value;
    return thenOr(serialized, (current) => {
      if (mount.route.view !== undefined) {
        if (runtime.renderView === undefined) {
          throw new HttpError("Internal Server Error", {
            code: "VIEW_ENGINE_MISSING",
            detail: "The route renders a view, but the platform mounted no view renderer.",
          });
        }
        const html = runtime.renderView(
          mount.route.view.template,
          current,
          mount.route.view.options,
        );
        return thenOr(
          html,
          (rendered) =>
            new Response(rendered, {
              status: 200,
              headers: { "content-type": "text/html; charset=utf-8" },
            }),
        ) as Response | Promise<Response>;
      }
      if (mount.route.sse === true) {
        return toEventStream(current, context);
      }
      return buildRouteResponse(current, context);
    }) as Response | Promise<Response>;
  };

  const guarded = needsBodyFirst
    ? (thenOr(decodeBodySlot(context, runtime, compiled), () => runGuards()) as
        | Response
        | Promise<Response>
        | undefined)
    : runGuards();
  return thenOr(guarded, (refusal) => {
    if (refusal !== undefined) {
      return refusal as Response;
    }
    return thenOr(runDecode(), () =>
      thenOr(runInterceptBefore(0), (shortCircuit) =>
        shortCircuit !== undefined
          ? thenOr(runInterceptAfter(0, shortCircuit), (value) => finishValue(value))
          : thenOr(runArgsAndHandler(), (value) =>
              thenOr(runInterceptAfter(0, value), (settled) => finishValue(settled)),
            ),
      ),
    );
  }) as Response | Promise<Response>;
}
