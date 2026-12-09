import { describe, expect, test } from "bun:test";
import type { RouteContext } from "@aponiajs/common";
import {
  GraphQLExecutionContext,
  GraphQLRequest,
  graphqlRequestHandler,
} from "./graphql-execution-context.ts";

/**
 * The guard context the GraphQL endpoint hands a declared guard. The guards
 * the module tests boot only read the request through `switchToHttp()`, so
 * the rest of the surface — the class and handler a guard's metadata lookup
 * reads, and the RPC and WebSocket hosts — is pinned here, directly, so a
 * guard written against routes keeps working unchanged on the endpoint.
 */
function requestContext(): RouteContext {
  return {
    request: new Request("http://localhost/graphql"),
    path: "/graphql",
    set: { headers: {}, status: 200 },
    body: { query: "{ hello }" },
    query: {},
    params: {},
    headers: {},
    cookie: {},
  } as unknown as RouteContext;
}

describe("GraphQLExecutionContext", () => {
  test("names itself as the class and handler a guard's metadata lookup reads", () => {
    const context = new GraphQLExecutionContext(requestContext(), "POST", "/graphql");

    expect(context.getClass()).toBe(GraphQLRequest);
    expect(context.getHandler()).toBe(graphqlRequestHandler);
    expect(context.getRoute()).toEqual({ method: "POST", path: "/graphql" });
    // The handler is an identity, never invoked: calling it pins that it
    // answers nothing.
    expect(graphqlRequestHandler()).toBeUndefined();
  });

  test("hands the guard the request it wraps, through the HTTP host", () => {
    const request = requestContext();
    const context = new GraphQLExecutionContext(request, "GET", "/graphql");

    expect(context.getContext()).toBe(request);
    expect(context.getRequest()).toBe(request);
    expect(context.getType()).toBe("http");
    expect(context.switchToHttp()).toBe(context);
  });

  test("reads the body back through the RPC host", () => {
    const request = requestContext();
    const context = new GraphQLExecutionContext(request, "POST", "/graphql");
    const rpc = context.switchToRpc();

    expect(rpc.getData()).toEqual({ query: "{ hello }" });
    expect(rpc.getContext()).toBe(request);
  });

  test("reads the body back through the WebSocket host, with no client and no pattern", () => {
    const context = new GraphQLExecutionContext(requestContext(), "POST", "/graphql");
    const ws = context.switchToWs();

    expect(ws.getClient()).toBeUndefined();
    expect(ws.getData()).toEqual({ query: "{ hello }" });
    expect(ws.getPattern()).toBe("");
  });
});
