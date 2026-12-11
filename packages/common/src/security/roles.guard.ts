import { Injectable } from "../decorators/decorators.ts";
import { Reflector } from "../enhancers/reflector.ts";
import { type CanActivate, type ExecutionContext } from "../interfaces/enhancer.interface.ts";
import { httpErrors } from "../exceptions/http-error.ts";

/**
 * Access control guard verifying role claims extracted via Reflector metadata.
 *
 * Reads `roles` metadata declared on route handlers or controller classes.
 * Also checks `isPublic` metadata to allow unauthenticated public access.
 *
 * States `authorizationMetadata: ["roles"]` so the boot check can tell that
 * this guard reads the `roles` key; a route declaring `@Roles()` with no
 * guard stating it fails the boot instead of shipping unprotected.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  /** The authorization metadata keys this guard reads. */
  static readonly authorizationMetadata: readonly string[] = Object.freeze(["roles"]);

  readonly #reflector: Reflector;

  constructor(reflector: Reflector) {
    this.#reflector = reflector;
  }

  /**
   * Evaluates role authorization for the incoming request context.
   *
   * @param context - The execution context.
   * @returns True if allowed, throws forbidden/unauthorized otherwise.
   */
  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.#reflector.getAllAndOverride<boolean>("isPublic", [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const requiredRoles = this.#reflector.getAllAndOverride<readonly string[]>("roles", [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = (request as unknown as { user?: { roles?: readonly string[] } }).user;

    if (!user || !user.roles || !Array.isArray(user.roles)) {
      throw httpErrors.forbidden("User does not possess required roles.");
    }

    const hasRole = requiredRoles.some((role) => user.roles?.includes(role));
    if (!hasRole) {
      throw httpErrors.forbidden("User does not possess required roles.");
    }

    return true;
  }
}
