import {
  APP_GUARD,
  RolesGuard,
  diagnosticError,
  getTokenName,
  type RouteAuthorization,
} from "@aponiajs/common";
import type { ModuleGraph } from "./module-graph.ts";

/**
 * One route the authorization check examines: what it declares and which
 * guards could enforce it.
 *
 * @internal
 */
export interface RouteAuthorizationInput {
  /** The HTTP method the route answers. */
  readonly method: string;
  /** The path the route mounts at. */
  readonly path: string;
  /** The controller class that declares the route. */
  readonly controller: string;
  /** The module the controller belongs to. */
  readonly module: string;
  /** The roles/permissions the route declares, when it declares any. */
  readonly authorization: RouteAuthorization | undefined;
  /**
   * Every guard that could run for the route: the route's own, its
   * controller's, and the application's. Entries are guard classes or guard
   * instances, exactly as the enhancer chain declares them.
   */
  readonly guards: readonly unknown[];
}

/** The compiled-route fields the authorization check reads, whatever platform lowered them. */
interface CompiledRouteLike {
  /** The HTTP method the route answers. */
  readonly method: string;
  /** The path the route mounts at. */
  readonly path: string;
  /** The roles/permissions the route declares, when it declares any. */
  readonly authorization?: RouteAuthorization;
  /** The enhancers the route declares, before any global ones are merged. */
  readonly enhancers?: { readonly guards?: readonly unknown[] };
}

/**
 * Whether a guard entry enforces a route's `@Roles()` declaration: it is
 * `RolesGuard` or a subclass of it.
 *
 * A custom guard that enforces roles must extend `RolesGuard` for the check
 * to recognize it; a guard that merely reads the same metadata under another
 * name is not counted, because the check cannot prove what it reads.
 *
 * @internal
 */
export function isRolesGuard(guard: unknown): boolean {
  return isGuardOf(guard, RolesGuard);
}

/**
 * Whether a guard entry enforces a route's `@Permissions()` declaration: it
 * is `PermissionsGuard` or a subclass of it.
 *
 * `PermissionsGuard` is matched by class name, because this package cannot
 * import `@aponiajs/auth` without reversing the dependency direction. A
 * class that merely shares the name skips the diagnostic but grants nothing:
 * the runtime guard still enforces, so the worst case is a missed boot
 * refusal, never an open route.
 *
 * @internal
 */
export function isPermissionsGuard(guard: unknown): boolean {
  const guardClass = authorizationGuardClass(guard);
  if (guardClass === undefined) {
    return false;
  }
  let current: unknown = guardClass;
  while (typeof current === "function") {
    if ((current as { readonly name?: unknown }).name === "PermissionsGuard") {
      return true;
    }
    current = Object.getPrototypeOf(current);
  }
  return false;
}

/**
 * Whether a guard entry enforces a route's `@Roles()` / `@Permissions()`
 * declaration: it is `RolesGuard`, `PermissionsGuard`, or a subclass of
 * either.
 *
 * @internal
 */
export function isAuthorizationGuard(guard: unknown): boolean {
  return isRolesGuard(guard) || isPermissionsGuard(guard);
}

/** Whether a guard entry is a class, or a subclass of it. */
function isGuardOf(guard: unknown, guardClass: new (...args: never[]) => unknown): boolean {
  const found = authorizationGuardClass(guard);
  if (found === undefined) {
    return false;
  }
  let current: unknown = found;
  while (typeof current === "function") {
    if (current === guardClass) {
      return true;
    }
    current = Object.getPrototypeOf(current);
  }
  return false;
}

/**
 * Refuses every route that declares roles or permissions but has no guard in
 * its enhancer chain that reads that declaration.
 *
 * A declaration with no guard that reads it is a fail-open authoring
 * mistake: `@Roles("admin")` on a route `RolesGuard` never runs for is a
 * route anyone may call. The boot fails with `UNGUARDED_AUTHORIZATION`
 * naming the module, controller, method, and path, so the mistake is caught
 * before the application answers a request. Roles need a `RolesGuard`,
 * permissions need a `PermissionsGuard`; one does not cover the other.
 *
 * @param routes - The routes to check, each with the guards that could run for it.
 * @throws An `AponiaError` with `UNGUARDED_AUTHORIZATION` for the first unguarded route.
 *
 * @internal
 */
export function assertRouteAuthorization(routes: readonly RouteAuthorizationInput[]): void {
  for (const route of routes) {
    const authorization = route.authorization;
    if (authorization === undefined) {
      continue;
    }
    const roles = Object.freeze([...(authorization.roles ?? [])]);
    const permissions = Object.freeze([...(authorization.permissions ?? [])]);
    const missingGuards: string[] = [];
    if (roles.length > 0 && !route.guards.some((guard) => isRolesGuard(guard))) {
      missingGuards.push("RolesGuard");
    }
    if (permissions.length > 0 && !route.guards.some((guard) => isPermissionsGuard(guard))) {
      missingGuards.push("PermissionsGuard");
    }
    if (missingGuards.length === 0) {
      continue;
    }
    const declared = [
      ...(roles.length > 0 ? [`roles ${JSON.stringify(roles)}`] : []),
      ...(permissions.length > 0 ? [`permissions ${JSON.stringify(permissions)}`] : []),
    ].join(" and ");
    throw diagnosticError(
      "UNGUARDED_AUTHORIZATION",
      {
        code: "APO-E203",
        title: `Route "${route.method} ${route.path}" in module "${route.module}" declares ${declared} but no ${missingGuards.join(" or ")} runs for it.`,
        help: `Add ${missingGuards.join(" and ")} to the route, its controller, or the application's guards.`,
      },
      {
        module: route.module,
        controller: route.controller,
        method: route.method,
        path: route.path,
        roles,
        permissions,
        missingGuards: Object.freeze(missingGuards),
      },
    );
  }
}

/**
 * Refuses a graph whose controllers carry compiled routes that declare roles
 * or permissions with no authorization guard in their enhancer chain.
 *
 * Only controllers that carry compiled routes are examined: the Elysia
 * platform lowers decorated controllers into `compiledRoutes` before the
 * graph is compiled, while the shared-bootstrap platforms lower theirs while
 * mounting, so their bootstrap calls assertRouteAuthorization itself.
 *
 * @param graph - The compiled graph to check.
 * @throws An `AponiaError` with `UNGUARDED_AUTHORIZATION` for the first unguarded route.
 */
export function validateRouteAuthorization(graph: ModuleGraph): void {
  const globalGuards = collectGlobalAuthorizationGuards(graph);
  const routes: RouteAuthorizationInput[] = [];
  for (const module of graph.modules) {
    for (const controller of module.controllers) {
      const compiledRoutes = (
        controller as { readonly compiledRoutes?: readonly CompiledRouteLike[] }
      ).compiledRoutes;
      if (compiledRoutes === undefined) {
        continue;
      }
      for (const route of compiledRoutes) {
        routes.push({
          method: route.method,
          path: route.path,
          controller: getTokenName(controller.token),
          module: module.id,
          authorization: route.authorization,
          guards: Object.freeze([...(route.enhancers?.guards ?? []), ...globalGuards]),
        });
      }
    }
  }
  assertRouteAuthorization(routes);
}

/**
 * The `APP_GUARD` providers the whole graph declares, as the guard classes or
 * instances they register.
 *
 * Only a class or a value entry names its guard statically: a factory guard
 * cannot be known without running it, so it is not counted, and an
 * application that provides its authorization guard only through a factory
 * must register it as a class or a value for the check to see it. Nothing is
 * resolved here, so a request-scoped provider is read, never constructed.
 *
 * @internal
 */
export function collectGlobalAuthorizationGuards(graph: ModuleGraph): readonly unknown[] {
  const guards: unknown[] = [];
  for (const module of graph.modules) {
    for (const provider of module.providers) {
      if (provider.provide !== APP_GUARD) {
        continue;
      }
      if (provider.kind === "class") {
        guards.push(provider.useClass);
      } else if (provider.kind === "value") {
        guards.push(provider.useValue);
      }
    }
  }
  return Object.freeze(guards);
}

/**
 * The class a guard entry names: the entry itself when it is a class, the
 * constructor when it is an instance, `undefined` otherwise.
 */
function authorizationGuardClass(guard: unknown): (new (...args: never[]) => unknown) | undefined {
  if (typeof guard === "function") {
    return guard as new (...args: never[]) => unknown;
  }
  if (typeof guard === "object" && guard !== null) {
    const constructor = (guard as { readonly constructor?: unknown }).constructor;
    return typeof constructor === "function"
      ? (constructor as new (...args: never[]) => unknown)
      : undefined;
  }
  return undefined;
}
