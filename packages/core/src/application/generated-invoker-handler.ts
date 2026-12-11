import {
  HttpError,
  rememberMatchedRoute,
  type HttpKernelOptions,
  type MountedRoute,
  type PlatformRouteContext,
  type RouteHandler,
} from "@aponiajs/common";
import { extractForbiddenResponse } from "../enhancers/enhancer-pipeline.ts";
import { StaticRouteExecutionContext } from "../enhancers/static-execution-context.ts";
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
} from "../routing/route-handler.ts";
import type { GeneratedInvoker } from "../routing/single-pass-pipeline.ts";

/**
 * Runs one route through the single-pass pipeline with a generated invoker
 * as the handler stage.
 *
 * The pipeline's own runtime invoker (`compileSinglePassInvoker` in
 * `../routing/single-pass-pipeline.ts`) binds the handler's arguments itself
 * at boot and calls the handler; this handler instead calls the generated
 * binding `aponia build` emitted, which already closed over the controller
 * instance and its argument bindings. Every other stage is the pipeline's:
 * the guards run before the decode, the decode before the handler, the
 * interceptors wrap the handler result, and the serializer, view, and SSE
 * handling finish the value — in `SINGLE_PASS_STAGE_ORDER`.
 *
 * This file mirrors `runSinglePassStages` in that module with exactly one
 * stage replaced: where the pipeline runs its argument plan and calls the
 * handler, this handler calls the generated binding with the already-decoded
 * context. The two must stay in step: a stage-order or guard/decode change
 * in the pipeline belongs here too, and the boot tests in
 * `single-pass-generated-invoker.spec.ts` prove the order through a generated
 * invoker (guard-before-decode, `interceptBefore` short-circuit, serializer
 * and SSE finishing) rather than by reading either file. The pipeline file
 * itself is owned by the pipeline track and is not edited here, which is why
 * the small predicates below (`hasBodyDependentGuard`, the zero-argument
 * fast path) are restated rather than imported.
 *
 * The binding is the handler stage only: it receives the context the decode
 * already filled and returns the handler's raw result, never a `Response`.
 * The platform builds the response around it, exactly as it would around the
 * handler's own return value.
 *
 * @param mount - The route the platform mounted.
 * @param options - The logger, state, pipes, and policies the boot resolved.
 * @param generated - The emitted binding for this route's handler.
 * @returns A handler that answers one request with a `Response`.
 */
export function createGeneratedInvokerHandler(
  mount: MountedRoute,
  options: HttpKernelOptions,
  generated: RouteHandler,
): GeneratedInvoker {
  assertRouteHandlerCoverage(mount);
  const runtime = createRouteExecutionRuntime(options);
  return compileGeneratedInvokerHandler(mount, runtime, generated);
}

/**
 * Composes the generated binding into the pipeline for one route.
 *
 * @param mount - The route the invoker answers for.
 * @param runtime - What the pipeline runs with.
 * @param generated - The emitted binding for this route's handler.
 * @returns The invoker for the route.
 */
export function compileGeneratedInvokerHandler(
  mount: MountedRoute,
  runtime: RouteExecutionRuntime,
  generated: RouteHandler,
): GeneratedInvoker {
  const compiled = compileRouteExecution(mount, runtime);
  const hasHooks = runtime.requestHooks.length > 0;
  const needsBodyFirst = compiled.hasBodyDecoding && hasBodyDependentGuard(mount);

  if (isZeroArgFastPath(mount, compiled, runtime)) {
    return (context: PlatformRouteContext): Response | Promise<Response> => {
      try {
        if (compiled.hasRouteSettings) {
          applyCompiledRouteSettings(mount.route, compiled, context);
        }
        const result = generated(context as never);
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
      const outcome = runGeneratedInvokerStages(
        mount,
        context,
        runtime,
        compiled,
        needsBodyFirst,
        generated,
      );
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
 * pipeline then decodes the body before the guards, for that route only.
 * Restated from the pipeline module; the default — guard before decode —
 * applies to every guard that stays silent.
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
 * Whether this route is a direct call of the generated binding.
 *
 * A route with no guard, pipe, interceptor, filter, or validator — and no
 * body to decode, serializer, view, SSE stream, or request hook — needs no
 * pipeline at all. Route settings (status, headers, deprecation) are
 * precompiled and still applied. The generated binding is itself the direct
 * `handler.call(instance)` for a zero-argument handler, so the fast path
 * keeps it rather than wrapping it in stages that have nothing to do.
 * Restated from the pipeline module.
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
 * Runs one request through the single-pass stages with the generated binding
 * as the handler stage.
 *
 * Each stage returns synchronously when it can and a promise only when it
 * must; `thenOr` is what keeps the chain synchronous end to end on a route
 * whose guards, validators, pipes, handler, and interceptors all return
 * synchronously. A failure at any stage propagates to the caller, which maps
 * it through the route's filters.
 */
function runGeneratedInvokerStages(
  mount: MountedRoute,
  context: PlatformRouteContext,
  runtime: RouteExecutionRuntime,
  compiled: CompiledRouteExecution,
  needsBodyFirst: boolean,
  generated: RouteHandler,
): Response | Promise<Response> {
  if (compiled.hasRouteSettings) {
    applyCompiledRouteSettings(mount.route, compiled, context);
  }

  // The instance resolves before the guards: a guard's execution context is
  // built from it. Resolving is a container lookup, not a decode, so it does
  // not leak the schema and does not pay parse cost. The handler function is
  // resolved for the same execution context; the generated binding owns the
  // call itself, so this read only proves the handler exists on the instance
  // the binding closed over.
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
          : thenOr(
              // The handler stage: the generated binding, called with the
              // already-decoded context. It returns the handler's raw result,
              // which the interceptors and the serializer then finish.
              generated(context as never),
              (value) => thenOr(runInterceptAfter(0, value), (settled) => finishValue(settled)),
            ),
      ),
    );
  }) as Response | Promise<Response>;
}
