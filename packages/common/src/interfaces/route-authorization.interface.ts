/**
 * The authorization a route declares with `@Roles()` / `@Permissions()`.
 *
 * The declaration is metadata only: a route is enforced only when a guard in
 * its enhancer chain reads it — `RolesGuard` for `roles`, `PermissionsGuard`
 * for `permissions`. A declaration with no such guard is a fail-open authoring
 * mistake, and the boot-time graph check refuses it with
 * `UNGUARDED_AUTHORIZATION`.
 */
export interface RouteAuthorization {
  /** The roles the route requires, when its handler or controller declares `@Roles()`. */
  readonly roles?: readonly string[];
  /** The permissions the route requires, when its handler or controller declares `@Permissions()`. */
  readonly permissions?: readonly string[];
}
