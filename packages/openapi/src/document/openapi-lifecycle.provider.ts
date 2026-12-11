import { createToken, type RequestLifecycleHook } from "@aponiajs/common";
import type { AponiaContainer } from "@aponiajs/core";
import { buildOpenApiDocument, type OpenApiDocument } from "./openapi-document.ts";
import type { OpenApiInfo } from "../interfaces/openapi-document.interface.ts";

/** What one registration's hook reads. @internal */
export interface OpenApiRuntime {
  readonly info: OpenApiInfo;
  readonly mountPath: string;
  readonly container: () => AponiaContainer | undefined;
}

/** The runtime token the hook injects. @internal */
export const OPENAPI_RUNTIME = createToken<OpenApiRuntime>("aponia.openapi.runtime");

/**
 * Creates the request lifecycle hook that serves the document and its HTML
 * index.
 *
 * The document is a framework-owned surface, not an application controller:
 * serving it through a hook keeps its routes out of the compiled route
 * plans, so an application that enables strict code generation does not
 * need a generated invoker for a route it never declared. The hook answers
 * only `GET` requests at exactly the mount path and `<path>/json`; anything
 * else falls through to routing, which answers it the way it would have
 * without the module.
 *
 * The document is built on the first request and kept: the route table a
 * boot mounts does not change after it starts, and a document built once
 * is the same document every client reads. A request that arrives before
 * the boot publishes the application container is answered `503`, because
 * there is no route table to describe yet.
 */
export function createOpenApiLifecycleHook(runtime: OpenApiRuntime): RequestLifecycleHook {
  let document: OpenApiDocument | undefined;

  return {
    name: "openapi",
    async onRequest(request: Request): Promise<Response | undefined> {
      if (request.method !== "GET") {
        return undefined;
      }
      const pathname = extractPathname(request.url);
      if (pathname === runtime.mountPath) {
        return new Response(uiPage(runtime.mountPath), {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      if (pathname !== `${runtime.mountPath}/json`) {
        return undefined;
      }
      const container = runtime.container();
      if (container === undefined) {
        return new Response(null, { status: 503 });
      }
      document ??= buildOpenApiDocument(container, runtime.info, runtime.mountPath);
      return Response.json(document, { headers: { "cache-control": "no-store" } });
    },
  };
}

function extractPathname(url: string): string {
  const schemeIndex = url.indexOf("://");
  const pathStart = schemeIndex === -1 ? 0 : url.indexOf("/", schemeIndex + 3);
  if (pathStart === -1) {
    return "/";
  }
  const queryIndex = url.indexOf("?", pathStart);
  return queryIndex === -1 ? url.slice(pathStart) : url.slice(pathStart, queryIndex);
}

function uiPage(mountPath: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>API documentation</title>
    <style>
      body { font-family: system-ui, sans-serif; margin: 2rem; }
      code { background: #f4f4f4; padding: 0.1rem 0.3rem; }
    </style>
  </head>
  <body>
    <h1>API documentation</h1>
    <p>The OpenAPI document is served as JSON at <code>${mountPath}/json</code>.</p>
    <p>Import it into any OpenAPI viewer or client generator.</p>
  </body>
</html>`;
}
