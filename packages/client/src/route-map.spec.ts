import { expect, test } from "bun:test";
import { frameworkVersion } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "../../../examples/eden-treaty/src/app.module.ts";
import { StaleRouteMapError } from "./index.ts";
import { assertRouteMapFresh, readLiveRoutes } from "./index.ts";
import type { LiveRoute, RouteMapArtifact } from "./index.ts";

function map(
  routes: RouteMapArtifact["routes"],
  overrides: Partial<RouteMapArtifact> = {},
): RouteMapArtifact {
  return Object.freeze({
    framework: frameworkVersion,
    routes: Object.freeze(routes),
    declined: Object.freeze([]),
    ...overrides,
  });
}

function live(method: string, path: string, controller: string): LiveRoute {
  return Object.freeze({ method, path, controller });
}

test("accepts a map whose routes exactly match the live routes", () => {
  const fresh = map([
    { method: "GET", path: "/users", controller: "UsersController", handler: "findAll" },
    { method: "GET", path: "/users/:id", controller: "UsersController", handler: "findById" },
  ]);
  expect(() =>
    assertRouteMapFresh(fresh, [
      live("GET", "/users", "UsersController"),
      live("GET", "/users/:id", "UsersController"),
    ]),
  ).not.toThrow();
});

test("accepts a map with no live routes to compare against, after the stamp check", () => {
  expect(() => assertRouteMapFresh(map([]), undefined)).not.toThrow();
});

test("refuses a map built by another framework release, even with no live routes", () => {
  const stale = map([], { framework: "0.0.0" });
  expect(() => assertRouteMapFresh(stale, undefined)).toThrow(StaleRouteMapError);
  try {
    assertRouteMapFresh(stale, undefined);
    expect.unreachable();
  } catch (error) {
    expect(error).toBeInstanceOf(StaleRouteMapError);
    const staleError = error as StaleRouteMapError;
    expect(staleError.code).toBe("STALE_ROUTE_MAP");
    expect(staleError.details.reason).toBe("framework");
    expect(staleError.details.mapFramework).toBe("0.0.0");
    expect(staleError.details.runningFramework).toBe(frameworkVersion);
  }
});

test("refuses a map naming a route the application no longer serves", () => {
  const stale = map([
    { method: "GET", path: "/users", controller: "UsersController", handler: "findAll" },
    { method: "DELETE", path: "/users/:id", controller: "UsersController", handler: "remove" },
  ]);
  try {
    assertRouteMapFresh(stale, [live("GET", "/users", "UsersController")]);
    expect.unreachable();
  } catch (error) {
    expect(error).toBeInstanceOf(StaleRouteMapError);
    const staleError = error as StaleRouteMapError;
    expect(staleError.details.reason).toBe("missing-route");
    expect(staleError.details.method).toBe("DELETE");
    expect(staleError.details.path).toBe("/users/:id");
    expect(staleError.details.controller).toBe("UsersController");
  }
});

test("refuses a map that predates a route the application serves", () => {
  const stale = map([
    { method: "GET", path: "/users", controller: "UsersController", handler: "findAll" },
  ]);
  try {
    assertRouteMapFresh(stale, [
      live("GET", "/users", "UsersController"),
      live("POST", "/users", "UsersController"),
    ]);
    expect.unreachable();
  } catch (error) {
    expect(error).toBeInstanceOf(StaleRouteMapError);
    const staleError = error as StaleRouteMapError;
    expect(staleError.details.reason).toBe("unknown-route");
    expect(staleError.details.method).toBe("POST");
    expect(staleError.details.path).toBe("/users");
  }
});

test("excuses live routes under a controller the map declined", () => {
  const fresh = map(
    [{ method: "GET", path: "/users", controller: "UsersController", handler: "findAll" }],
    {
      declined: Object.freeze([
        {
          controller: "VersionedController",
          reason: "the route carries @Version(), which generated routes do not carry",
        },
      ]),
    },
  );
  expect(() =>
    assertRouteMapFresh(fresh, [
      live("GET", "/users", "UsersController"),
      live("GET", "/v1/legacy", "VersionedController"),
    ]),
  ).not.toThrow();
});

test("strips the application prefix from live paths before comparing", () => {
  const fresh = map([
    { method: "GET", path: "/users", controller: "UsersController", handler: "findAll" },
  ]);
  expect(() =>
    assertRouteMapFresh(fresh, [live("GET", "/api/users", "UsersController")], {
      prefix: "/api",
    }),
  ).not.toThrow();
  expect(() =>
    assertRouteMapFresh(fresh, [live("GET", "/api/users", "UsersController")], {
      prefix: "api",
    }),
  ).not.toThrow();
});

test("reads the live routes out of a booted application", async () => {
  const application = await AponiaFactory.create(AppModule, { logger: false });
  try {
    const routes = readLiveRoutes(application);
    expect(routes).toBeDefined();
    expect(routes?.map((route) => `${route.method} ${route.path}`).toSorted()).toEqual([
      "GET /users",
      "GET /users/:id",
      "POST /users",
    ]);
    expect(routes?.every((route) => route.controller === "UsersController")).toBe(true);
  } finally {
    await application.close();
  }
});

test("reads no live routes from an application with no boot diagnostics", () => {
  const routes = readLiveRoutes({
    get<T>(): T {
      return undefined as T;
    },
  });
  expect(routes).toBeUndefined();
});

test("reads no live routes when the application's get throws", () => {
  const routes = readLiveRoutes({
    get<T>(): T {
      throw new Error("no such token");
    },
  });
  expect(routes).toBeUndefined();
});
