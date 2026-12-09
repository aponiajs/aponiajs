import { expect, test } from "bun:test";
import {
  AponiaError,
  Reflector,
  RolesGuard,
  SetMetadata,
  assertAuthorizationGuardCoverage,
  isAuthorizationGuard,
  readAuthorizationMetadata,
  readAuthorizationMetadataFromClass,
  type CanActivate,
} from "../index.ts";

class SampleController {
  @SetMetadata("roles", ["admin"])
  admin(): string {
    return "admin";
  }

  @SetMetadata("permissions", ["users:read"])
  permitted(): string {
    return "permitted";
  }

  open(): string {
    return "open";
  }
}

@SetMetadata("roles", ["admin"])
class ClassRolesController {
  list(): string {
    return "list";
  }
}

class PublicRolesController {
  @SetMetadata("isPublic", true)
  @SetMetadata("roles", ["admin"])
  open(): string {
    return "open";
  }
}

class CustomRolesGuard implements CanActivate {
  static readonly authorizationMetadata: readonly string[] = Object.freeze(["roles"]);

  canActivate(): boolean {
    return true;
  }
}

class PlainGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

const rolesGuard = new RolesGuard(new Reflector());

test("reads the roles key from RolesGuard, as an instance and as a class", () => {
  expect(readAuthorizationMetadata(rolesGuard)).toEqual(["roles"]);
  expect(readAuthorizationMetadataFromClass(RolesGuard)).toEqual(["roles"]);
  expect(isAuthorizationGuard(rolesGuard, "roles")).toBe(true);
  expect(isAuthorizationGuard(rolesGuard, "permissions")).toBe(false);
});

test("reads the keys a custom guard class states and none from a plain guard", () => {
  const custom = new CustomRolesGuard();
  expect(readAuthorizationMetadata(custom)).toEqual(["roles"]);
  expect(isAuthorizationGuard(custom, "roles")).toBe(true);
  expect(isAuthorizationGuard(custom, "permissions")).toBe(false);
  expect(readAuthorizationMetadata(new PlainGuard())).toEqual([]);
  expect(isAuthorizationGuard(new PlainGuard(), "roles")).toBe(false);
});

test("reads the keys a forwarder value carries on itself", () => {
  const forwarder = Object.freeze({
    canActivate: (): boolean => true,
    authorizationMetadata: Object.freeze(["permissions"]),
  }) as CanActivate;
  expect(readAuthorizationMetadata(forwarder)).toEqual(["permissions"]);
  expect(isAuthorizationGuard(forwarder, "permissions")).toBe(true);
  expect(isAuthorizationGuard(forwarder, "roles")).toBe(false);
});

test("passes a route whose roles metadata a guard reads", () => {
  const instance = new SampleController();
  expect(() =>
    assertAuthorizationGuardCoverage({
      controller: SampleController,
      handler: instance.admin,
      guards: [rolesGuard],
    }),
  ).not.toThrow();
});

test("passes a route with no authorization metadata whatever its guards", () => {
  const instance = new SampleController();
  expect(() =>
    assertAuthorizationGuardCoverage({
      controller: SampleController,
      handler: instance.open,
      guards: [],
    }),
  ).not.toThrow();
});

test("fails the boot when a route declares roles but no guard reads them", () => {
  const instance = new SampleController();
  let failure: unknown;
  try {
    assertAuthorizationGuardCoverage({
      controller: SampleController,
      handler: instance.admin,
      guards: [],
    });
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(AponiaError);
  expect((failure as AponiaError).code).toBe("INVALID_CONFIGURATION");
  expect((failure as AponiaError).details).toMatchObject({
    controller: "SampleController",
    handler: "admin",
    metadata: "roles",
  });
});

test("fails the boot when the guards read a different key than the route declares", () => {
  const instance = new SampleController();
  let failure: unknown;
  try {
    assertAuthorizationGuardCoverage({
      controller: SampleController,
      handler: instance.permitted,
      guards: [rolesGuard],
    });
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(AponiaError);
  expect((failure as AponiaError).code).toBe("INVALID_CONFIGURATION");
  expect((failure as AponiaError).details).toMatchObject({
    controller: "SampleController",
    handler: "permitted",
    metadata: "permissions",
  });
});

test("fails the boot when roles are declared on the controller class and no guard reads them", () => {
  const instance = new ClassRolesController();
  let failure: unknown;
  try {
    assertAuthorizationGuardCoverage({
      controller: ClassRolesController,
      handler: instance.list,
      guards: [],
    });
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(AponiaError);
  expect((failure as AponiaError).code).toBe("INVALID_CONFIGURATION");
  expect((failure as AponiaError).details).toMatchObject({
    controller: "ClassRolesController",
    handler: "list",
    metadata: "roles",
  });
});

test("passes a public route whose roles metadata no guard reads", () => {
  const instance = new PublicRolesController();
  expect(() =>
    assertAuthorizationGuardCoverage({
      controller: PublicRolesController,
      handler: instance.open,
      guards: [],
    }),
  ).not.toThrow();
});
