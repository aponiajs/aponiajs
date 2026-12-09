import { describe, expect, test } from "bun:test";
import { Controller, Get, Injectable } from "../decorators/decorators.ts";
import { SetMetadata } from "../enhancers/metadata.ts";
import { Header, HttpCode } from "./response-metadata.ts";
import { Serialize } from "./response-serializer.ts";
import { Sse } from "./sse.ts";
import { UseFilters, UseGuards } from "../enhancers/enhancer.decorator.ts";
import { UsePipes } from "../pipes/pipe.decorator.ts";
import { Version } from "./versioning.ts";
import { type CanActivate, type ExceptionFilter } from "../interfaces/enhancer.interface.ts";
import { type PipeTransform } from "../interfaces/pipe.interface.ts";
import { compileRoutes } from "../index.ts";

@Injectable()
class ClassGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

@Injectable()
class MethodGuard implements CanActivate {
  canActivate(): boolean {
    return true;
  }
}

@Injectable()
class ClassFilter implements ExceptionFilter {
  catch(): void {}
}

@Injectable()
class MethodFilter implements ExceptionFilter {
  catch(): void {}
}

@Injectable()
class ClassPipe implements PipeTransform {
  transform(value: unknown): unknown {
    return value;
  }
}

@Injectable()
class MethodPipe implements PipeTransform {
  transform(value: unknown): unknown {
    return value;
  }
}

const serialize = (value: unknown): unknown => value;

@Controller("users")
@UseGuards(ClassGuard)
@UseFilters(ClassFilter)
@UsePipes(ClassPipe)
class UsersController {
  @Get(":id")
  @UseGuards(MethodGuard)
  @UseFilters(MethodFilter)
  @UsePipes(MethodPipe)
  @Header("x-user", "declared")
  @HttpCode(201)
  @Serialize(serialize)
  find(): string {
    return "user";
  }

  @Get(":id/events")
  @Version("2")
  @Sse()
  events(): string {
    return "event";
  }
}

describe("compileRoutes", () => {
  const routes = compileRoutes(UsersController, "/users");

  test("joins the controller path, the route path, and a version prefix", () => {
    expect(routes.map((route) => route.path)).toEqual(["/users/:id", "/v2/users/:id/events"]);
    expect(routes[1]?.version).toBe("2");
  });

  test("keeps guards and interceptors outward-in and filters most-specific-first", () => {
    expect(routes[0]?.enhancers.guards).toEqual([ClassGuard, MethodGuard]);
    expect(routes[0]?.enhancers.filters).toEqual([MethodFilter, ClassFilter]);
    expect(routes[0]?.pipes).toEqual([ClassPipe, MethodPipe]);
  });

  test("carries the declarations a runtime applies to the answer", () => {
    expect(routes[0]?.responseHeaders).toEqual({ "x-user": "declared" });
    expect(routes[0]?.httpCode).toBe(201);
    expect(routes[0]?.serializer).toBe(serialize);
    expect(routes[1]?.sse).toBe(true);
  });

  test("refuses nothing: a controller with no route decorator compiles to an empty plan", () => {
    @Controller("health")
    class HealthController {}

    expect(compileRoutes(HealthController, "/health")).toEqual([]);
  });

  test("carries no authorization when no roles or permissions are declared", () => {
    expect(routes[0]?.authorization).toBeUndefined();
    expect(routes[1]?.authorization).toBeUndefined();
  });

  test("reads roles from the handler and permissions from the controller", () => {
    @Controller("admin")
    @SetMetadata("permissions", ["users:read"])
    class AdminController {
      @Get()
      @SetMetadata("roles", ["admin"])
      list(): string {
        return "users";
      }
    }

    const [adminRoute] = compileRoutes(AdminController, "/admin");

    expect(adminRoute?.authorization).toEqual({
      roles: ["admin"],
      permissions: ["users:read"],
    });
  });

  test("prefers the handler declaration over the controller declaration", () => {
    @Controller("reports")
    @SetMetadata("roles", ["viewer"])
    class ReportsController {
      @Get()
      @SetMetadata("roles", ["admin"])
      list(): string {
        return "reports";
      }
    }

    const [reportRoute] = compileRoutes(ReportsController, "/reports");

    expect(reportRoute?.authorization).toEqual({ roles: ["admin"] });
  });

  test("freezes the authorization arrays so no later mutation changes the plan", () => {
    const roles = ["admin"];
    @Controller("frozen")
    class FrozenController {
      @Get()
      @SetMetadata("roles", roles)
      list(): string {
        return "frozen";
      }
    }

    const [frozenRoute] = compileRoutes(FrozenController, "/frozen");

    expect(Object.isFrozen(frozenRoute?.authorization?.roles)).toBe(true);
  });
});
