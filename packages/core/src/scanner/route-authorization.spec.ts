import { describe, expect, test } from "bun:test";
import { AponiaError, Reflector, RolesGuard } from "@aponiajs/common";
import {
  assertRouteAuthorization,
  isAuthorizationGuard,
  isPermissionsGuard,
  isRolesGuard,
  type RouteAuthorizationInput,
} from "../index.ts";

/** A guard that authenticates but reads no authorization metadata. */
class AuthGuard {
  canActivate(): boolean {
    return true;
  }
}

/** The authorization guard `@aponiajs/auth` provides, by name. */
class PermissionsGuard {
  canActivate(): boolean {
    return true;
  }
}

class StrictRolesGuard extends RolesGuard {}
class StrictPermissionsGuard extends PermissionsGuard {}

function captureAponiaError(run: () => unknown): AponiaError {
  try {
    run();
  } catch (error) {
    if (error instanceof AponiaError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected the operation to throw an AponiaError.");
}

function route(
  authorization: RouteAuthorizationInput["authorization"],
  guards: readonly unknown[],
): RouteAuthorizationInput {
  return {
    method: "GET",
    path: "/users",
    controller: "UsersController",
    module: "UsersModule",
    authorization,
    guards,
  };
}

describe("@aponiajs/core route authorization guards", () => {
  test("recognizes RolesGuard by identity and its subclasses by lineage", () => {
    expect(isRolesGuard(RolesGuard)).toBe(true);
    expect(isRolesGuard(StrictRolesGuard)).toBe(true);
    expect(isRolesGuard(new RolesGuard(new Reflector()))).toBe(true);
    expect(isRolesGuard(AuthGuard)).toBe(false);
    expect(isRolesGuard(PermissionsGuard)).toBe(false);
    expect(isRolesGuard("RolesGuard")).toBe(false);
    expect(isRolesGuard(undefined)).toBe(false);
  });

  test("recognizes PermissionsGuard by name and its subclasses by lineage", () => {
    expect(isPermissionsGuard(PermissionsGuard)).toBe(true);
    expect(isPermissionsGuard(StrictPermissionsGuard)).toBe(true);
    expect(isPermissionsGuard(new PermissionsGuard())).toBe(true);
    expect(isPermissionsGuard(RolesGuard)).toBe(false);
    expect(isPermissionsGuard(AuthGuard)).toBe(false);
    expect(isPermissionsGuard(undefined)).toBe(false);
  });

  test("treats either authorization guard as an authorization guard", () => {
    expect(isAuthorizationGuard(RolesGuard)).toBe(true);
    expect(isAuthorizationGuard(PermissionsGuard)).toBe(true);
    expect(isAuthorizationGuard(AuthGuard)).toBe(false);
  });

  test("passes a route that declares nothing, whatever guards run for it", () => {
    expect(() => assertRouteAuthorization([route(undefined, [])])).not.toThrow();
    expect(() => assertRouteAuthorization([route(undefined, [AuthGuard])])).not.toThrow();
  });

  test("refuses a route whose only guard is not a guard class", () => {
    const error = captureAponiaError(() =>
      assertRouteAuthorization([
        {
          method: "GET",
          path: "/admin",
          controller: "AdminController",
          module: "AdminModule",
          authorization: { roles: ["admin"] },
          guards: ["not-a-guard"],
        },
      ]),
    );

    expect(error.code).toBe("UNGUARDED_AUTHORIZATION");
    expect(error.details.missingGuards).toEqual(["RolesGuard"]);
  });

  test("refuses a route whose only guard has no constructor", () => {
    const error = captureAponiaError(() =>
      assertRouteAuthorization([route({ roles: ["admin"] }, [Object.create(null)])]),
    );

    expect(error.code).toBe("UNGUARDED_AUTHORIZATION");
    expect(error.details.missingGuards).toEqual(["RolesGuard"]);
  });

  test("refuses a route that declares roles with no guard at all", () => {
    const error = captureAponiaError(() =>
      assertRouteAuthorization([route({ roles: ["admin"] }, [])]),
    );

    expect(error.code).toBe("UNGUARDED_AUTHORIZATION");
    expect(error.details).toEqual(
      expect.objectContaining({
        module: "UsersModule",
        controller: "UsersController",
        method: "GET",
        path: "/users",
        roles: ["admin"],
        permissions: [],
        missingGuards: ["RolesGuard"],
      }),
    );
    expect((error.details.diagnostic as { code: string }).code).toBe("APO-E203");
    expect(error.message).toContain("error[APO-E203]:");
  });

  test("refuses a route that declares roles when only an authentication guard runs", () => {
    const error = captureAponiaError(() =>
      assertRouteAuthorization([route({ roles: ["admin"] }, [AuthGuard])]),
    );

    expect(error.code).toBe("UNGUARDED_AUTHORIZATION");
    expect(error.details).toEqual(expect.objectContaining({ missingGuards: ["RolesGuard"] }));
  });

  test("refuses a route that declares roles when only a permissions guard runs", () => {
    const error = captureAponiaError(() =>
      assertRouteAuthorization([route({ roles: ["admin"] }, [PermissionsGuard])]),
    );

    expect(error.code).toBe("UNGUARDED_AUTHORIZATION");
    expect(error.details).toEqual(expect.objectContaining({ missingGuards: ["RolesGuard"] }));
  });

  test("passes a route that declares roles when RolesGuard runs for it", () => {
    expect(() =>
      assertRouteAuthorization([route({ roles: ["admin"] }, [AuthGuard, RolesGuard])]),
    ).not.toThrow();
    expect(() =>
      assertRouteAuthorization([route({ roles: ["admin"] }, [StrictRolesGuard])]),
    ).not.toThrow();
    expect(() =>
      assertRouteAuthorization([route({ roles: ["admin"] }, [new RolesGuard(new Reflector())])]),
    ).not.toThrow();
  });

  test("refuses a route that declares permissions with no permissions guard", () => {
    const error = captureAponiaError(() =>
      assertRouteAuthorization([route({ permissions: ["users:read"] }, [RolesGuard])]),
    );

    expect(error.code).toBe("UNGUARDED_AUTHORIZATION");
    expect(error.details).toEqual(expect.objectContaining({ missingGuards: ["PermissionsGuard"] }));
  });

  test("passes a route that declares permissions when PermissionsGuard runs for it", () => {
    expect(() =>
      assertRouteAuthorization([route({ permissions: ["users:read"] }, [PermissionsGuard])]),
    ).not.toThrow();
    expect(() =>
      assertRouteAuthorization([route({ permissions: ["users:read"] }, [StrictPermissionsGuard])]),
    ).not.toThrow();
  });

  test("requires both guards when a route declares roles and permissions", () => {
    const both = { roles: ["admin"], permissions: ["users:read"] };
    const error = captureAponiaError(() => assertRouteAuthorization([route(both, [RolesGuard])]));
    expect(error.code).toBe("UNGUARDED_AUTHORIZATION");
    expect(error.details).toEqual(expect.objectContaining({ missingGuards: ["PermissionsGuard"] }));

    expect(() =>
      assertRouteAuthorization([route(both, [RolesGuard, PermissionsGuard])]),
    ).not.toThrow();
  });

  test("refuses the first unguarded route and leaves the rest unchecked", () => {
    const error = captureAponiaError(() =>
      assertRouteAuthorization([
        route({ roles: ["admin"] }, [RolesGuard]),
        route({ roles: ["admin"] }, []),
        route({ roles: ["admin"] }, []),
      ]),
    );

    expect(error.code).toBe("UNGUARDED_AUTHORIZATION");
    expect(error.details).toEqual(expect.objectContaining({ path: "/users" }));
  });
});
