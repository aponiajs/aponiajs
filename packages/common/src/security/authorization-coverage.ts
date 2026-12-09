import { AponiaError } from "../exceptions/aponia-error.ts";
import { Reflector } from "../enhancers/reflector.ts";
import type { CanActivate } from "../interfaces/enhancer.interface.ts";
import type { ClassToken } from "../interfaces/token.interface.ts";

/** The authorization metadata keys a guard can declare it reads. */
export type AuthorizationMetadataKey = "roles" | "permissions";

const authorizationMetadataKeys: readonly AuthorizationMetadataKey[] = ["roles", "permissions"];

/**
 * The authorization metadata keys a guard class declares it reads.
 *
 * @param guardClass - The guard class whose static `authorizationMetadata` is read.
 * @returns The keys the class states, or an empty list when it states none.
 */
export function readAuthorizationMetadataFromClass(
  guardClass: ClassToken<unknown>,
): readonly AuthorizationMetadataKey[] {
  const statics = (guardClass as unknown as { readonly authorizationMetadata?: readonly unknown[] })
    .authorizationMetadata;
  return Array.isArray(statics) ? filterAuthorizationMetadata(statics) : [];
}

/**
 * The authorization metadata keys a guard declares it reads.
 *
 * A guard states what it reads with a static `authorizationMetadata` array —
 * `RolesGuard` states `["roles"]`, `PermissionsGuard` states
 * `["permissions"]` — so a boot check can tell whether a route's `@Roles` or
 * `@Permissions` metadata is read by any guard, without instantiating or
 * running one. A custom guard that reads either key states the same array on
 * its class. A forwarder the framework built around a request-scoped guard
 * class carries the class's array on the forwarder value itself, because the
 * forwarder's constructor is not the guard's.
 */
export function readAuthorizationMetadata(guard: CanActivate): readonly AuthorizationMetadataKey[] {
  const declared = (guard as { readonly authorizationMetadata?: readonly unknown[] })
    .authorizationMetadata;
  if (Array.isArray(declared)) {
    return filterAuthorizationMetadata(declared);
  }
  return readAuthorizationMetadataFromClass(guard.constructor as unknown as ClassToken<unknown>);
}

function filterAuthorizationMetadata(
  values: readonly unknown[],
): readonly AuthorizationMetadataKey[] {
  return values.filter(
    (value): value is AuthorizationMetadataKey => value === "roles" || value === "permissions",
  );
}

/** Whether a guard reads the given authorization metadata key. */
export function isAuthorizationGuard(guard: CanActivate, key: AuthorizationMetadataKey): boolean {
  return readAuthorizationMetadata(guard).includes(key);
}

const reflector = new Reflector();

/**
 * Refuses a route whose `@Roles` or `@Permissions` metadata no guard reads.
 *
 * Authorization metadata that no guard enforces is a silent no-op: the route
 * answers as if it were unprotected, and nothing at request time says so.
 * This check runs once per route while it mounts, so the mistake fails the
 * boot with `INVALID_CONFIGURATION` — naming the controller, the handler, and
 * the metadata key — instead of shipping an unprotected route.
 *
 * A route marked `@Public()` is exempt: it deliberately answers without
 * authorization, so its metadata (if any) needs no guard.
 *
 * @param input - The controller, its handler, and the guards the route runs.
 * @throws An `AponiaError` with `INVALID_CONFIGURATION` when a declared
 * metadata key has no guard reading it.
 */
export function assertAuthorizationGuardCoverage(input: {
  readonly controller: ClassToken<unknown>;
  readonly handler: (...arguments_: never[]) => unknown;
  readonly guards: readonly CanActivate[];
}): void {
  const { controller, handler, guards } = input;
  if (reflector.getAllAndOverride<boolean>("isPublic", [handler, controller]) === true) {
    return;
  }
  for (const key of authorizationMetadataKeys) {
    const declared = reflector.getAllAndOverride<readonly unknown[]>(key, [handler, controller]);
    if (declared === undefined || declared.length === 0) {
      continue;
    }
    if (!guards.some((guard) => isAuthorizationGuard(guard, key))) {
      throw new AponiaError(
        "INVALID_CONFIGURATION",
        `Route "${controller.name}.${handler.name}" declares "${key}" metadata but no guard reads it, so the metadata would silently do nothing.`,
        { controller: controller.name, handler: handler.name, metadata: key },
      );
    }
  }
}
