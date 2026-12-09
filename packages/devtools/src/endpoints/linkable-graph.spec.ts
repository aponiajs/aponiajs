import { describe, expect, test } from "bun:test";
import { buildLinkableGraph } from "./linkable-graph.ts";
import type { AponiaApplicationInspection } from "@aponiajs/platform-elysia";

describe("linkable-graph", () => {
  test("generates interconnected nodes and edges from inspection data", () => {
    const inspection: AponiaApplicationInspection = {
      rootModule: "AppModule",
      modules: [
        {
          id: "DatabaseModule",
          instanceId: undefined,
          imports: [],
          controllers: [],
          providers: [
            {
              token: "DatabaseService",
              kind: "class",
              dependencies: [],
            },
          ],
          exports: ["DatabaseService"],
        },
        {
          id: "AppModule",
          instanceId: undefined,
          imports: ["DatabaseModule"],
          controllers: ["AppController"],
          providers: [
            {
              token: "AppService",
              kind: "class",
              dependencies: ["DatabaseService"],
            },
            {
              token: "UnusedService",
              kind: "class",
              dependencies: [],
            },
          ],
          exports: [],
        },
      ],
      routes: [
        {
          method: "GET",
          path: "/hello",
          module: "AppModule",
          controller: "AppController",
          handler: "getHello",
          parameters: [],
        },
      ],
      gateways: [
        {
          module: "AppModule",
          token: "AppGateway",
          path: "/ws",
          events: ["ping"],
        },
      ],
      invokers: { accepted: false, reason: "No generated invoker artifact was supplied." },
      artifacts: { invokers: null, descriptors: null },
    };

    const graph = buildLinkableGraph(inspection);

    expect(graph.nodes.length).toBeGreaterThan(0);
    expect(graph.edges.length).toBeGreaterThan(0);

    // Verify node IDs
    const nodeIds = graph.nodes.map((n) => n.id);
    expect(nodeIds).toContain("module:AppModule");
    expect(nodeIds).toContain("module:DatabaseModule");
    expect(nodeIds).toContain("controller:AppController");
    expect(nodeIds).toContain("provider:DatabaseService");
    expect(nodeIds).toContain("provider:AppService");
    expect(nodeIds).toContain("provider:UnusedService");
    expect(nodeIds).toContain("gateway:AppGateway");
    expect(nodeIds).toContain("route:GET:/hello");

    // Verify edges
    expect(
      graph.edges.some(
        (e) =>
          e.source === "module:AppModule" &&
          e.target === "module:DatabaseModule" &&
          e.type === "MODULE_IMPORTS",
      ),
    ).toBe(true);

    expect(
      graph.edges.some(
        (e) =>
          e.source === "module:DatabaseModule" &&
          e.target === "provider:DatabaseService" &&
          e.type === "MODULE_EXPORTS",
      ),
    ).toBe(true);

    expect(
      graph.edges.some(
        (e) =>
          e.source === "provider:AppService" &&
          e.target === "provider:DatabaseService" &&
          e.type === "INJECTS",
      ),
    ).toBe(true);

    expect(
      graph.edges.some(
        (e) =>
          e.source === "controller:AppController" &&
          e.target === "route:GET:/hello" &&
          e.type === "MOUNTS_ROUTE",
      ),
    ).toBe(true);

    // Verify diagnostics
    expect(graph.diagnostics.unusedProviders).toContain("UnusedService");
    expect(graph.diagnostics.unusedProviders).not.toContain("DatabaseService");
    expect(graph.diagnostics.unusedProviders).not.toContain("AppService");
  });

  test("reports the module cycle a foreign record states rather than recursing", () => {
    // A compiled graph refuses an import cycle, so a record holding one was
    // written by a copy of the platform this release does not own. The
    // projection still has to answer: the cycle is reported as diagnostics and
    // the walk terminates instead of recursing forever.
    const inspection: AponiaApplicationInspection = {
      rootModule: "A",
      modules: [
        {
          id: "A",
          instanceId: undefined,
          imports: ["B"],
          controllers: [],
          providers: [],
          exports: [],
        },
        {
          id: "B",
          instanceId: undefined,
          imports: ["A"],
          controllers: [],
          providers: [],
          exports: [],
        },
      ],
      routes: [],
      gateways: [],
      invokers: { accepted: false, reason: "no artifact" },
      artifacts: { invokers: null, descriptors: null },
    };

    const graph = buildLinkableGraph(inspection);

    expect(graph.diagnostics.circularDependencies).toEqual(["module:A -> module:B -> module:A"]);
  });
});

test("labels a module carrying plugin metadata as a plugin node", () => {
  const inspection: AponiaApplicationInspection = {
    rootModule: "AppModule",
    modules: [
      {
        id: "plugin:clock",
        instanceId: undefined,
        pluginMetadata: { name: "clock", version: "1.0.3" },
        imports: [],
        controllers: [],
        providers: [],
        exports: [],
      },
      {
        id: "AppModule",
        instanceId: undefined,
        imports: ["plugin:clock"],
        controllers: [],
        providers: [],
        exports: [],
      },
    ],
    routes: [],
    gateways: [],
    invokers: { accepted: false, reason: undefined },
    artifacts: { invokers: null, descriptors: null },
  };

  const graph = buildLinkableGraph(inspection);

  const pluginNode = graph.nodes.find((node) => node.id === "module:plugin:clock");
  expect(pluginNode?.metadata).toEqual({
    isRoot: false,
    instanceId: undefined,
    isPlugin: true,
    pluginName: "clock",
  });
  const ordinaryNode = graph.nodes.find((node) => node.id === "module:AppModule");
  expect(ordinaryNode?.metadata).toEqual({ isRoot: true, instanceId: undefined });
});
