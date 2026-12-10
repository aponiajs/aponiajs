import { expect, test } from "bun:test";
import { analyzeControllerRoutes } from "./controller-routes.ts";
import { emitRouteMap } from "./route-map.ts";
import { collectSourceImports } from "./source-imports.ts";
import type { DescriptorSourceFile } from "../interfaces/descriptor-emitter.interface.ts";
import type {
  AnalyzedController,
  AnalyzedEnhancers,
  AnalyzedRoute,
} from "../interfaces/controller-routes.interface.ts";

/**
 * The route map is the client half of what `aponia build` lowers, so its
 * emitter is covered in the Bun lane only, beside the descriptor emitter's
 * specs: the generated module calls no public contract of its own, and what
 * these tests add is CLI-internal analysis with no public type or runtime
 * behavior of its own. The client package's own lanes cover the map's
 * consumption.
 */

const provenance = Object.freeze({ framework: "1.0.3" });
const generatedFile = "/project/src/routes.generated.ts";

const emptyEnhancers: AnalyzedEnhancers = Object.freeze({
  guards: [],
  interceptors: [],
  filters: [],
  unreadable: undefined,
});

const emptyDescriptors: DescriptorSourceFile["descriptors"] = Object.freeze({
  modules: [],
  controllers: [],
  injectables: [],
  gateways: [],
  dynamicModules: [],
  validationModels: [],
  pluginImports: [],
});

function route(
  overrides: Partial<AnalyzedRoute> & Pick<AnalyzedRoute, "method" | "methodName">,
): AnalyzedRoute {
  return Object.freeze({
    path: "",
    promiseCapable: true,
    declaresSynchronousReturn: false,
    declaresParameters: false,
    usesArgumentsObject: false,
    parameters: [],
    enhancers: emptyEnhancers,
    schema: undefined,
    ...overrides,
  });
}

function controller(
  className: string,
  path: string,
  routes: readonly AnalyzedRoute[],
): AnalyzedController {
  return Object.freeze({ className, path, routes });
}

function sourceFile(
  file: string,
  source: string,
  controllers: readonly AnalyzedController[],
): DescriptorSourceFile {
  return Object.freeze({
    file,
    imports: collectSourceImports(source, file),
    descriptors: emptyDescriptors,
    controllers,
  });
}

const usersSource = `import { Controller, Get, Post } from "@aponiajs/common";
import { z } from "zod";
import { CreateUserSchema, UserSchema } from "./user.schema.ts";
import { t } from "elysia";

export const SearchQuery = z.object({ q: z.string().optional() });

@Controller("users")
export class UsersController {}
`;

test("emits one route per declared handler with the joined path and copied schema slots", () => {
  const emitted = emitRouteMap(
    [
      sourceFile("/project/src/users.controller.ts", usersSource, [
        controller("UsersController", "users", [
          route({
            method: "GET",
            methodName: "findAll",
            schema: Object.freeze({
              slots: [
                Object.freeze({
                  slot: "query",
                  expression: "SearchQuery",
                  unreadable: undefined,
                }),
                Object.freeze({
                  slot: "response",
                  expression: "t.Array(UserSchema)",
                  unreadable: undefined,
                }),
              ],
              unreadable: undefined,
            }),
          }),
          route({
            method: "GET",
            methodName: "findById",
            path: ":id",
            schema: Object.freeze({
              slots: [
                Object.freeze({
                  slot: "params",
                  expression: "t.Object({ id: t.Number() })",
                  unreadable: undefined,
                }),
                Object.freeze({
                  slot: "response",
                  expression: "UserSchema",
                  unreadable: undefined,
                }),
              ],
              unreadable: undefined,
            }),
          }),
          route({
            method: "POST",
            methodName: "create",
            schema: Object.freeze({
              slots: [
                Object.freeze({
                  slot: "body",
                  expression: "CreateUserSchema",
                  unreadable: undefined,
                }),
                Object.freeze({
                  slot: "response",
                  expression: "{ 201: UserSchema, 422: t.Object({ message: t.String() }) }",
                  unreadable: undefined,
                }),
              ],
              unreadable: undefined,
            }),
          }),
        ]),
      ]),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toEqual([]);
  expect(emitted.source).toContain(`framework: "1.0.3",`);
  expect(emitted.source).toContain(`export const routeMapArtifact = Object.freeze({`);
  // No trailing `as const` on the outer freeze call: a const assertion can
  // only apply to a literal, never to a call expression (TS1355), and the
  // `as const` inside the call already keeps the literals literal — freeze
  // returns `Readonly` of them.
  expect(emitted.source).toContain(`});`);
  expect(emitted.source).not.toContain(`}) as const;`);
  // Every entry and both arrays carry `as const` inside their freeze call:
  // the client folds the routes tuple into its treaty type, so a widened
  // method or path would leave it with no route to call.
  expect(emitted.source).toContain(`} as const),`);
  expect(emitted.source).toContain(`] as const),`);
  expect(emitted.source).toContain(`method: "GET",`);
  expect(emitted.source).toContain(`path: "/users",`);
  expect(emitted.source).toContain(`path: "/users/:id",`);
  expect(emitted.source).toContain(`controller: "UsersController",`);
  expect(emitted.source).toContain(`handler: "findAll",`);
  expect(emitted.source).toContain(`query: SearchQuery,`);
  expect(emitted.source).toContain(`response: t.Array(UserSchema),`);
  expect(emitted.source).toContain(`params: t.Object({ id: t.Number() }),`);
  expect(emitted.source).toContain(`body: CreateUserSchema,`);
  expect(emitted.source).toContain(
    `response: { 201: UserSchema, 422: t.Object({ message: t.String() }) },`,
  );
  // One import line per name the copied slots read, resolved against the
  // generated file; a name read twice is imported once. The raw emitter writes
  // one line per name — the formatter merges same-specifier lines when the
  // build writes the file — so `z` is absent: no slot reads it, because the
  // `SearchQuery` slot names the const rather than its initializer.
  expect(emitted.source).toContain(`import { SearchQuery } from "./users.controller.ts";`);
  expect(emitted.source).toContain(`import { t } from "elysia";`);
  expect(emitted.source).toContain(`import { UserSchema } from "./user.schema.ts";`);
  expect(emitted.source).toContain(`import { CreateUserSchema } from "./user.schema.ts";`);
  expect(emitted.source.match(/import \{ UserSchema \}/g)).toHaveLength(1);
  expect(emitted.source).toContain(`declined: Object.freeze([`);
});

test("joins an empty prefix and an empty route path to the root path", () => {
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/app.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";`,
        [controller("AppController", "", [route({ method: "GET", methodName: "hello" })])],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toEqual([]);
  expect(emitted.source).toContain(`path: "/",`);
});

test("normalizes a route path that carries its own leading slash", () => {
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/app.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";`,
        [
          controller("AppController", "users", [
            route({ method: "GET", methodName: "audit", path: "/audit" }),
          ]),
        ],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toEqual([]);
  expect(emitted.source).toContain(`path: "/users/audit",`);
});

test("emits an empty route map with the framework stamp when no controller was read", () => {
  const emitted = emitRouteMap([], generatedFile, provenance);

  expect(emitted.declined).toEqual([]);
  expect(emitted.source).toContain(`framework: "1.0.3",`);
  expect(emitted.source).toContain(`routes: Object.freeze([`);
  expect(emitted.source).toContain(`declined: Object.freeze([`);
  expect(emitted.source).not.toContain(`controller:`);
});

test("declines a controller whose route the analysis reports unreadable and keeps the rest", () => {
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/versioned.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";`,
        [
          controller("VersionedController", "v", [
            route({
              method: "GET",
              methodName: "versioned",
              unreadable: "the route carries @Version(), which generated routes do not carry",
            }),
          ]),
        ],
      ),
      sourceFile(
        "/project/src/app.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";`,
        [controller("AppController", "", [route({ method: "GET", methodName: "hello" })])],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toHaveLength(1);
  expect(emitted.declined[0]?.controller).toBe("VersionedController");
  expect(emitted.declined[0]?.file).toBe("/project/src/versioned.controller.ts");
  expect(emitted.declined[0]?.reason).toContain("@Version()");
  expect(emitted.source).toContain(`path: "/",`);
  // The declined controller is named in the map's `declined` list, but its
  // route is not among the map's routes.
  expect(emitted.source).not.toContain(`path: "/v",`);
  expect(emitted.source).toContain(`controller: "VersionedController",`);
});

test("declines a controller whose schema slot cannot be reproduced", () => {
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/spread.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";`,
        [
          controller("SpreadController", "spread", [
            route({
              method: "GET",
              methodName: "spread",
              schema: Object.freeze({
                slots: [],
                unreadable: "the schema spreads another schema, which cannot be copied",
              }),
            }),
          ]),
        ],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toHaveLength(1);
  expect(emitted.declined[0]?.controller).toBe("SpreadController");
  expect(emitted.source).not.toContain(`path: "/spread",`);
});

test("declines a controller whose schema slot reads a name the file cannot name", () => {
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/guessing.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";`,
        [
          controller("GuessingController", "guess", [
            route({
              method: "GET",
              methodName: "guess",
              schema: Object.freeze({
                slots: [
                  Object.freeze({
                    slot: "response",
                    expression: "MissingSchema",
                    unreadable: undefined,
                  }),
                ],
                unreadable: undefined,
              }),
            }),
          ]),
        ],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toHaveLength(1);
  expect(emitted.declined[0]?.reason).toContain(`"MissingSchema"`);
  expect(emitted.source).not.toContain(`path: "/guess",`);
});

test("declines a controller whose route declares no route at all", () => {
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/empty.controller.ts",
        `import { Controller } from "@aponiajs/common";`,
        [controller("EmptyController", "empty", [])],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toHaveLength(1);
  expect(emitted.declined[0]?.controller).toBe("EmptyController");
  expect(emitted.source).toContain(`routes: Object.freeze([`);
});

test("declines every controller needing a name two declarations both claim", () => {
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/a.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";
import { UserSchema } from "./a.schema.ts";`,
        [
          controller("AController", "a", [
            route({
              method: "GET",
              methodName: "a",
              schema: Object.freeze({
                slots: [
                  Object.freeze({
                    slot: "response",
                    expression: "UserSchema",
                    unreadable: undefined,
                  }),
                ],
                unreadable: undefined,
              }),
            }),
          ]),
        ],
      ),
      sourceFile(
        "/project/src/b.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";
import { UserSchema } from "./b.schema.ts";`,
        [
          controller("BController", "b", [
            route({
              method: "GET",
              methodName: "b",
              schema: Object.freeze({
                slots: [
                  Object.freeze({
                    slot: "response",
                    expression: "UserSchema",
                    unreadable: undefined,
                  }),
                ],
                unreadable: undefined,
              }),
            }),
          ]),
        ],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toHaveLength(2);
  expect(emitted.declined.map((decline) => decline.controller).toSorted()).toEqual([
    "AController",
    "BController",
  ]);
  expect(emitted.declined[0]?.reason).toContain(`"UserSchema"`);
  expect(emitted.source).not.toContain(`path: "/a",`);
  expect(emitted.source).not.toContain(`path: "/b",`);
});

test("declines a controller whose schema reads the artifact's own name", () => {
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/self.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";
import { routeMapArtifact } from "./somewhere.ts";`,
        [
          controller("SelfController", "self", [
            route({
              method: "GET",
              methodName: "self",
              schema: Object.freeze({
                slots: [
                  Object.freeze({
                    slot: "response",
                    expression: "routeMapArtifact",
                    unreadable: undefined,
                  }),
                ],
                unreadable: undefined,
              }),
            }),
          ]),
        ],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toHaveLength(1);
  expect(emitted.declined[0]?.reason).toContain(`"routeMapArtifact"`);
});

test("keeps a route whose enhancers the analysis could not read, because the map never runs them", () => {
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/guarded.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";`,
        [
          controller("GuardedController", "guarded", [
            route({
              method: "GET",
              methodName: "guarded",
              enhancers: Object.freeze({
                guards: [],
                interceptors: [],
                filters: [],
                unreadable: "the guard list is a factory call, which cannot be read",
              }),
            }),
          ]),
        ],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toEqual([]);
  expect(emitted.source).toContain(`path: "/guarded",`);
});

test("records a computed handler name as a label instead of declining the route", () => {
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/computed.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";`,
        [
          controller("ComputedController", "computed", [
            route({ method: "GET", methodName: "[Symbol.iterator]" }),
          ]),
        ],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toEqual([]);
  expect(emitted.source).toContain(`handler: "[Symbol.iterator]",`);
});

test("a versioned controller read from real source is declined by the analysis itself", () => {
  const source = `import { Controller, Get, Version } from "@aponiajs/common";

@Controller("versioned")
@Version("1")
export class VersionedController {
  @Get()
  versioned(): string {
    return "v1";
  }
}
`;
  const found = analyzeControllerRoutes(source, "/project/src/versioned.controller.ts");
  const emitted = emitRouteMap(
    [
      Object.freeze({
        file: "/project/src/versioned.controller.ts",
        imports: collectSourceImports(source, "/project/src/versioned.controller.ts"),
        descriptors: emptyDescriptors,
        controllers: found,
      }),
    ],
    generatedFile,
    provenance,
  );

  expect(found).toHaveLength(1);
  expect(emitted.declined).toHaveLength(1);
  expect(emitted.declined[0]?.controller).toBe("VersionedController");
  expect(emitted.source).not.toContain(`path: "/versioned",`);
});

test("declines a controller whose schema slot the analysis reports unreadable", () => {
  // Distinct from a whole-schema unreadable: one slot carries the reason,
  // and the controller is declined with exactly that reason.
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/slot.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";`,
        [
          controller("SlotController", "slot", [
            route({
              method: "GET",
              methodName: "slot",
              schema: Object.freeze({
                slots: [
                  Object.freeze({
                    slot: "response",
                    expression: "UserSchema",
                    unreadable: "the response slot reads a computed value",
                  }),
                ],
                unreadable: undefined,
              }),
            }),
          ]),
        ],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toHaveLength(1);
  expect(emitted.declined[0]?.controller).toBe("SlotController");
  expect(emitted.declined[0]?.reason).toContain("computed value");
  expect(emitted.source).not.toContain(`path: "/slot",`);
});

test("keeps a controller that needs no ambiguous name", () => {
  // Two controllers claim one name and both decline; a third that needs
  // nothing ambiguous is still emitted.
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/a.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";
import { UserSchema } from "./a.schema.ts";`,
        [
          controller("AController", "a", [
            route({
              method: "GET",
              methodName: "a",
              schema: Object.freeze({
                slots: [
                  Object.freeze({
                    slot: "response",
                    expression: "UserSchema",
                    unreadable: undefined,
                  }),
                ],
                unreadable: undefined,
              }),
            }),
          ]),
        ],
      ),
      sourceFile(
        "/project/src/b.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";
import { UserSchema } from "./b.schema.ts";`,
        [
          controller("BController", "b", [
            route({
              method: "GET",
              methodName: "b",
              schema: Object.freeze({
                slots: [
                  Object.freeze({
                    slot: "response",
                    expression: "UserSchema",
                    unreadable: undefined,
                  }),
                ],
                unreadable: undefined,
              }),
            }),
          ]),
        ],
      ),
      sourceFile(
        "/project/src/c.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";`,
        [controller("CController", "c", [route({ method: "GET", methodName: "c" })])],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toHaveLength(2);
  expect(emitted.declined.map((decline) => decline.controller).toSorted()).toEqual([
    "AController",
    "BController",
  ]);
  expect(emitted.source).toContain(`path: "/c",`);
  expect(emitted.source).toContain(`controller: "CController",`);
});

test("copies namespace, default, and aliased imports in their own shapes", () => {
  const emitted = emitRouteMap(
    [
      sourceFile(
        "/project/src/namespaced.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";
import * as schemas from "./schemas.ts";`,
        [
          controller("NamespacedController", "namespaced", [
            route({
              method: "GET",
              methodName: "namespaced",
              schema: Object.freeze({
                slots: [
                  Object.freeze({
                    slot: "response",
                    expression: "schemas.User",
                    unreadable: undefined,
                  }),
                ],
                unreadable: undefined,
              }),
            }),
          ]),
        ],
      ),
      sourceFile(
        "/project/src/defaulted.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";
import User from "./user.ts";`,
        [
          controller("DefaultedController", "defaulted", [
            route({
              method: "GET",
              methodName: "defaulted",
              schema: Object.freeze({
                slots: [
                  Object.freeze({
                    slot: "response",
                    expression: "User",
                    unreadable: undefined,
                  }),
                ],
                unreadable: undefined,
              }),
            }),
          ]),
        ],
      ),
      sourceFile(
        "/project/src/aliased.controller.ts",
        `import { Controller, Get } from "@aponiajs/common";
import { User as UserSchema } from "./user.schema.ts";`,
        [
          controller("AliasedController", "aliased", [
            route({
              method: "GET",
              methodName: "aliased",
              schema: Object.freeze({
                slots: [
                  Object.freeze({
                    slot: "response",
                    expression: "UserSchema",
                    unreadable: undefined,
                  }),
                ],
                unreadable: undefined,
              }),
            }),
          ]),
        ],
      ),
    ],
    generatedFile,
    provenance,
  );

  expect(emitted.declined).toEqual([]);
  expect(emitted.source).toContain(`import * as schemas from "./schemas.ts";`);
  expect(emitted.source).toContain(`import User from "./user.ts";`);
  expect(emitted.source).toContain(`import { User as UserSchema } from "./user.schema.ts";`);
  expect(emitted.source).toContain(`response: schemas.User,`);
  expect(emitted.source).toContain(`response: User,`);
  expect(emitted.source).toContain(`response: UserSchema,`);
});
