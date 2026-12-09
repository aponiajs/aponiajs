import {
  APP_FILTER,
  APP_GUARD,
  APP_INTERCEPTOR,
  APP_PIPE,
  getCatchMetadata,
  matchesFilter,
  readAuthorizationMetadataFromClass,
  type ApplicationEnhancer,
  type ApplicationEnhancerBinding,
  type ArgumentsHost,
  type CanActivate,
  type ExecutionContext,
  type ClassToken,
  type ExceptionFilter,
  type Interceptor,
  type ModuleDefinition,
  type PipeTransform,
  type Token,
} from "@aponiajs/common";
import type { AponiaContainer } from "../injector/container.ts";

/**
 * One application-enhancer declaration, with the module that declared it.
 *
 * The module travels beside the entry because a class is resolved in the scope
 * it was declared in, exactly as a route-level class is: a class the declaring
 * module cannot reach raises `MISSING_PROVIDER` rather than being constructed
 * with no dependencies.
 *
 * @internal
 */
export interface ApplicationEnhancerOccurrence<T> {
  readonly module: ModuleDefinition;
  readonly entry: ApplicationEnhancer<T>;
}

/**
 * Every declaration of one application-enhancer token, in run order.
 *
 * A module may declare the same `APP_*` token more than once — the four tokens
 * are the only ones exempt from the duplicate-token rule — and an entry may be
 * an array. Collection walks the compiled modules in graph order and each
 * module's providers in declaration order, so the result is the order the
 * application declared. An array is expanded where it was declared.
 *
 * @param container - The booted container.
 * @param token - The `APP_*` token to collect.
 * @param bindRequest - Builds one forwarder for a request-scoped provider record.
 * @returns The declarations, in run order.
 *
 * @internal
 */
export function collectApplicationEnhancerEntries<T>(
  container: AponiaContainer,
  token: Token<unknown>,
  bindRequest?: (
    resolve: (context: ArgumentsHost) => ApplicationEnhancerBinding<T> | undefined,
    module: ModuleDefinition,
  ) => T,
): readonly ApplicationEnhancerOccurrence<T>[] {
  const occurrences: ApplicationEnhancerOccurrence<T>[] = [];
  for (const module of container.graph.modules) {
    for (const provider of module.providers) {
      if (provider.provide !== token) {
        continue;
      }
      if (bindRequest !== undefined && container.graph.requiresRequestContext(module, provider)) {
        const entry = bindRequest(
          (context) =>
            container.resolveProvider(module, provider, requestScope(container, context)),
          module,
        );
        occurrences.push(Object.freeze({ module, entry }));
        continue;
      }
      const value = container.resolveProvider<ApplicationEnhancerBinding<T> | undefined>(
        module,
        provider,
      );
      if (value === undefined) {
        continue;
      }
      if (Array.isArray(value)) {
        for (const entry of value) {
          occurrences.push(Object.freeze({ module, entry }));
        }
      } else {
        occurrences.push(Object.freeze({ module, entry: value as ApplicationEnhancer<T> }));
      }
    }
  }
  return Object.freeze(occurrences);
}

/**
 * Resolves one declaration to the instance that runs.
 *
 * A class is resolved in its declaring module; a class the module cannot reach
 * is refused with the same `MISSING_PROVIDER` a missing dependency raises. There
 * is deliberately no fallback that constructs the class with no dependencies.
 *
 * @internal
 */
export function resolveApplicationEnhancer<T>(
  container: AponiaContainer,
  occurrence: ApplicationEnhancerOccurrence<T>,
): T {
  const { module, entry } = occurrence;
  if (typeof entry === "function") {
    return container.resolveModuleProvider(module, entry as Token<unknown>) as T;
  }
  return entry as T;
}

/** The application-wide guards, in declaration order. */
export function resolveApplicationGuards(container: AponiaContainer): readonly CanActivate[] {
  const occurrences = collectApplicationEnhancerEntries<CanActivate>(
    container,
    APP_GUARD,
    (resolve, module) =>
      Object.freeze({
        async canActivate(context: ExecutionContext) {
          const binding = resolve(context);
          if (binding === undefined || (Array.isArray(binding) && binding.length === 0)) {
            return false;
          }
          const entries = Array.isArray(binding)
            ? (binding as readonly ApplicationEnhancer<CanActivate>[])
            : [binding as ApplicationEnhancer<CanActivate>];
          for (const entry of entries) {
            const guard =
              typeof entry === "function"
                ? container.resolveModuleProvider(module, entry, requestScope(container, context))
                : entry;
            if (!(await guard.canActivate(context))) {
              return false;
            }
          }
          return true;
        },
      }),
  );
  return Object.freeze(
    occurrences.map(({ entry, module }) => httpEnhancerResolver.guard(container, module, entry)),
  );
}

/** The application-wide interceptors, in declaration order. */
export function resolveApplicationInterceptors(container: AponiaContainer): readonly Interceptor[] {
  return Object.freeze(
    collectApplicationEnhancerEntries<Interceptor>(container, APP_INTERCEPTOR).map(
      ({ entry, module }) => httpEnhancerResolver.interceptor(container, module, entry),
    ),
  );
}

/** One application-wide filter with the exception types it declared. */
export interface ResolvedApplicationFilter {
  readonly instance: ExceptionFilter;
  readonly catch: readonly ClassToken<unknown>[];
}

/** The application-wide filters, in declaration order. */
export function resolveApplicationFilters(
  container: AponiaContainer,
): readonly ResolvedApplicationFilter[] {
  return Object.freeze(
    collectApplicationEnhancerEntries<ExceptionFilter>(container, APP_FILTER).map(
      ({ entry, module }) => httpEnhancerResolver.filter(container, module, entry),
    ),
  );
}

function requestScope(container: AponiaContainer, host: ArgumentsHost): object {
  return container.httpRequestScope(host.getContext());
}

function resolveHttpClass<T>(
  container: AponiaContainer,
  module: ModuleDefinition,
  token: ClassToken<unknown>,
  bind: (resolve: (host: ArgumentsHost) => T, implementation: ClassToken<unknown> | undefined) => T,
): T {
  const location = container.graph.locate(module, token);
  if (container.graph.requiresRequestContext(location.module, location.provider)) {
    return bind(
      (host) =>
        container.resolveProvider<T>(
          location.module,
          location.provider,
          requestScope(container, host),
        ),
      location.provider.kind === "class" ? location.provider.useClass : undefined,
    );
  }
  return container.resolveModuleProvider(module, token) as T;
}

/** Resolves HTTP enhancer classes without instantiating request-scoped providers at mount. @internal */
export const httpEnhancerResolver = Object.freeze({
  guard(
    container: AponiaContainer,
    module: ModuleDefinition,
    entry: ClassToken<unknown> | CanActivate,
  ): CanActivate {
    return typeof entry === "function"
      ? resolveHttpClass<CanActivate>(container, module, entry, (resolve, implementation) =>
          Object.freeze({
            canActivate: (context: ExecutionContext) => resolve(context).canActivate(context),
            // A forwarder stands in for a request-scoped guard class, so it
            // carries that class's authorization marker: without it the boot
            // check cannot tell the forwarder reads `@Roles`/`@Permissions`.
            authorizationMetadata:
              implementation === undefined
                ? Object.freeze([])
                : readAuthorizationMetadataFromClass(implementation),
          }),
        )
      : entry;
  },

  interceptor(
    container: AponiaContainer,
    module: ModuleDefinition,
    entry: ClassToken<unknown> | Interceptor,
  ): Interceptor {
    if (typeof entry !== "function") {
      return entry;
    }
    return resolveHttpClass<Interceptor>(container, module, entry, (resolve) =>
      Object.freeze({
        interceptBefore: (context: ExecutionContext) => resolve(context).interceptBefore?.(context),
        interceptAfter: (context: ExecutionContext, response: unknown) =>
          resolve(context).interceptAfter?.(context, response),
      }),
    );
  },

  filter(
    container: AponiaContainer,
    module: ModuleDefinition,
    entry: ClassToken<unknown> | ExceptionFilter,
  ): ResolvedApplicationFilter {
    let scopedCatch: readonly ClassToken<unknown>[] | undefined;
    const instance =
      typeof entry === "function"
        ? resolveHttpClass<ExceptionFilter>(container, module, entry, (resolve, implementation) => {
            scopedCatch = implementation ? getCatchMetadata(implementation) : Object.freeze([]);
            return Object.freeze({
              catch(exception: unknown, host: ArgumentsHost) {
                const filter = resolve(host);
                if (
                  implementation === undefined &&
                  !matchesFilter(
                    getCatchMetadata(filter.constructor as ClassToken<unknown>),
                    exception,
                  )
                ) {
                  return undefined;
                }
                return filter.catch(exception, host);
              },
            });
          })
        : entry;
    return Object.freeze({
      instance,
      catch: scopedCatch ?? getCatchMetadata(instance.constructor as ClassToken<unknown>),
    });
  },
});

/** The application-wide pipes, in declaration order. */
export function resolveApplicationPipeOccurrences(
  container: AponiaContainer,
): readonly ApplicationEnhancerOccurrence<PipeTransform>[] {
  return collectApplicationEnhancerEntries<PipeTransform>(container, APP_PIPE);
}
