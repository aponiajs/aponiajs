# @aponiajs/serverless

Serverless adapters for AponiaJS: a Web Fetch handler for worker runtimes, an
AWS Lambda handler for API Gateway HTTP API (payload 2.0) and REST API
(payload 1.0), Application Load Balancer targets, and Lambda Function URLs,
an Azure Functions handler for the Node.js v4 HTTP trigger, a Google
Cloud Functions handler for the functions-framework, and Vercel and Netlify
Edge Function handlers — plus Lambda response streaming for large bodies
and SSE.

```bash
bun add @aponiajs/serverless@alpha
```

## In an Aponia application

Build the application once at module scope, then hand it to the handler the
runtime expects:

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, {
  logger: ["error", "warn"],
});
```

`application.handle` is the same entrypoint `listen` uses, so a serverless
handler exercises the real container, routes, guards, and filters.

## Web Fetch

An Aponia application already answers `Request` with `Response`, so a worker
runtime mounts it directly:

```ts
import { toFetchHandler } from "@aponiajs/serverless";
import { application } from "./application.ts";

const handle = toFetchHandler(application);
export default { fetch: handle };
```

## AWS Lambda

```ts
import { createLambdaHandler } from "@aponiajs/serverless";
import { application } from "./application.ts";

export const handler = createLambdaHandler(application);
```

`handler` answers every HTTP trigger Lambda supports through this package:
API Gateway HTTP API (payload 2.0), API Gateway REST API (payload 1.0),
Application Load Balancer targets, and Lambda Function URLs. The handler
detects the trigger from the event shape — no configuration is needed. The
event becomes a standard `Request`: `rawPath`/`path`, the query string,
headers, `cookies`, and a body decoded from base64 when the gateway says it
is encoded. The `Response` becomes the proxy result: a text content type whose
bytes are valid UTF-8 travels as text, every other body travels base64, so a
binary response is never corrupted.

`set-cookie` headers become the payload 2.0 `cookies` array or the payload 1.0
/ ALB `multiValueHeaders` entry, because both gateways drop duplicate header
names. Every other header keeps its single value.

### Application Load Balancer

An ALB target event carries the payload 1.0 shape and is told apart by
`requestContext.elb.targetGroupArn`. Its multi-value headers and query strings
map the same way the REST API's do: every value is kept, so a header the
client sent twice still arrives twice. A request body is limited to 1 MB by
the load balancer.

### Lambda Function URLs

A Function URL event follows the API Gateway HTTP API payload format 2.0, with
`routeKey` and `stage` set to the sentinel `"$default"`. It takes the same
path as a payload 2.0 event, including the `cookies` array for `set-cookie`.

## Azure Functions

```ts
import { createAzureFunctionsHandler } from "@aponiajs/serverless";
import { application } from "./application.ts";

export const httpTrigger = createAzureFunctionsHandler(application);
```

`createAzureFunctionsHandler` builds an Azure Functions Node.js v4 HTTP
handler; register it as the `handler` of an `app.http` route. The trigger
request becomes a standard `Request`: its URL, method, headers, and body. The
`Response` returns in the v4 shape: a status, headers, a `cookies` array for
`set-cookie`, and a text or binary body. A binary body travels as
`Uint8Array`, never as a base64 string, so it is never corrupted by a string
decode. The request and response types are structural, so the real
`@azure/functions` `HttpRequest` and `HttpResponseInit` satisfy them without
this package depending on `@azure/functions`.

## Google Cloud Functions

```ts
import { createGcpFunctionHandler } from "@aponiajs/serverless";
import { application } from "./application.ts";

export const handler = createGcpFunctionHandler(application);
```

`createGcpFunctionHandler` builds a Google Cloud Functions HTTP handler. The
functions-framework (1st gen) and Cloud Run (2nd gen) both invoke a plain
`(request, response)` function, so the same handler serves both. The
framework's request becomes a standard `Request`: `originalUrl` (or `url`),
headers, and a body from `rawBody` when present, else the framework-parsed
`body` re-encoded as JSON. The response is written through the Express-style
response: status, headers, `set-cookie` as one array, and a text or binary
body. A binary body travels as a `Buffer`, never as a base64 string, so it is
never corrupted by a string decode. The request and response types are
structural, so the real Express `Request` and `Response` satisfy them without
this package depending on Express.

## Vercel and Netlify Edge

```ts
// api/index.ts (Vercel); a Netlify Edge Function exports
// toNetlifyHandler(application) the same way.
import { toVercelHandler } from "@aponiajs/serverless";
import { application } from "./application.ts";

export default toVercelHandler(application);
export const config = { runtime: "edge" };
```

`toVercelHandler` and `toNetlifyHandler` adapt the application to an Edge
Function's default export: a handler that takes a `Request` and returns a
`Response`. Both hosts accept the same shape, so each handler is
`toFetchHandler` under a name that states the intended host; the entrypoint
reads as its deployment target. Vercel states `export const config =
{ runtime: "edge" }` beside the handler, Netlify states
`export const config = { path: "/*" }`.

Edge runtimes restrict Node APIs: a feature package that uses one —
`node:fs`, `node:net`, or `node:crypto` outside the Web Crypto surface —
fails on the edge even though it boots in-process, and `Bun.*` APIs are
unavailable too. Boot the application on a fetch-native platform (Hono or
H3) and keep Node-only packages out of the graph.

## Response streaming

The buffered handler above reads the whole response into memory before
returning it. For large bodies and SSE, use the streaming handler instead —
it writes the response metadata and then pipes the body chunk by chunk, so the
first SSE event reaches the client before the response completes and a large
download never sits whole in memory:

```ts
import { createStreamingLambdaHandler } from "@aponiajs/serverless";
import { application } from "./application.ts";

// The same application, the same triggers — a separate streaming path.
export const handler = createStreamingLambdaHandler(application);
```

Streaming is a separate path from the buffered one: `createLambdaHandler`
keeps its behavior exactly, and the streaming handler never calls the buffered
`readBody`. The function must run on the Lambda Node.js runtime with response
streaming enabled, so the `awslambda` global is present; creating the handler
outside Lambda without an explicit `runtime` throws instead of failing on the
first invocation.

Cold start is unchanged: the application is still booted once, before the
first request, and the whole module graph loads. Streaming changes how the
response travels, not how the application starts.

## How this differs from NestJS

NestJS ships no Lambda adapter of its own: the documented path wraps the
Express adapter with `@vendia/serverless-express` and boots the application
with `app.init()` instead of `app.listen()` (docs.nestjs.com/faq/serverless).
AponiaJS ships the adapter in this package, so there is no third-party bridge
to install — `createLambdaHandler` takes the already-booted application, and
the same handler answers API Gateway, ALB, and Function URL events.

## Limits

The adapter translates the gateway envelope; it adds no authentication, CORS,
or timeout policy of its own, and it does not run the application's graceful
shutdown (a serverless invocation has no process to drain). Configure those at
the gateway and in the application.
