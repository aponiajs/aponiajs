# Testing an Application

Use `application.handle(new Request(...))` to exercise a route through the real module graph and container without opening a port. The Elysia factory supports this directly. `@aponiajs/testing` adds per-test provider overrides and fixture teardown. A WebSocket upgrade uses a listener, which the kit can bind to an available port.

## Evidence a change must carry

When contributing to AponiaJS, assert the outcome a caller can observe. Choose the cases that apply to the change. [Repository verification rules](../../RULES.md).

| Category        | What to verify                                                                              |
| --------------- | ------------------------------------------------------------------------------------------- |
| Success         | The returned value or response body.                                                        |
| Rejection       | The status, media type, `AponiaError.code`, and structured error details as applicable.     |
| Boundaries      | Empty, missing, duplicate, ambiguous, and oversized inputs.                                 |
| Lifecycle       | Reuse, isolation, cleanup, and state across a second boot or a close.                       |
| Execution shape | Synchronous, asynchronous, and Promise-returning behavior where the contract supports them. |
| Compatibility   | Every authoring path or toolchain lane affected by the change.                              |
| Regression      | The reported failing case, with an assertion that fails before the fix.                     |

Prefer assertions on public results over private field names, incidental log wording, or snapshots of implementation details.

## CI lanes

For framework contributions, run `bun run check`, `bun run test:coverage`, and `bun run test:vite-plus`, plus the lanes required by the changed areas. Run `bun run build` before the generated-app test when changing CLI templates, manifests, or packed output. Use a package or file filter during iteration. [Test-lane ownership](../../RULES.md#test-lane-ownership).

| Lane                 | Command                      | Verification                                                                                          |
| -------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| Bun tests            | `bun run test:coverage`      | Behavior plus 98% aggregate line coverage, 95% function coverage, and the 95% per-package line floor. |
| Vite+ conformance    | `bun run test:vite-plus`     | Public types and runtime behavior under the alternate toolchain.                                      |
| Examples             | `bun run test:examples`      | Documented application behavior end to end.                                                           |
| Generated app        | `bun run test:generated-app` | The packed CLI produces an application that installs, builds, and boots.                              |
| Documentation guards | `bun test scripts`           | Links, wording, versions, and agent guide conventions.                                                |
| Docs site            | `bun run docs:build`         | Page rendering and search index generation.                                                           |

## The test kit

Install `@aponiajs/testing` as a development dependency in an Elysia application.

```bash
bun add --dev @aponiajs/testing
```

Call `createTestApplication(AppModule)` to get a builder. Add overrides before `compile()` so the container creates the application with the replacements already in place. The following test assumes `POST /users` accepts a JSON name and echoes the created user's name. It asserts both the status and body and closes the fixture even if an assertion fails.

```ts
import { expect, test } from "bun:test";
import { createTestApplication } from "@aponiajs/testing";
import { AppModule } from "../src/app.module.ts";

test("creates a user", async () => {
  const application = await createTestApplication(AppModule).compile();

  try {
    const response = await application.handle(
      new Request("http://localhost/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Ada" }),
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ name: "Ada" });
  } finally {
    await application.close();
  }
});
```

Without overrides, `compile()` passes the original root to the factory. The builder defaults to `logger: false`. The builder accepts `TestApplicationOptions`, the factory's `AponiaApplicationOptions`, including `plugins`, `health`, and global enhancers. Supply a level array or `LoggerService` when a test needs log output. See [Logging](./logging.md).

The test wrapper exposes the native application as `AnyElysia`. `configureNative` is available through the factory directly, which preserves the specialized Elysia type. See [Escape hatches](#escape-hatches).

`close()` is idempotent. `TestApplication` also implements `AsyncDisposable`, so `await using` runs the same teardown when the test leaves scope.

```ts
await using application = await createTestApplication(AppModule).compile();
```

Use your runner's `test`, `expect`, and mocking utilities. The builder works with `bun:test`, `vite-plus/test`, or `node:test`. A provider override changes dependency injection bindings. A dependency loaded by a direct source import stays under the test runner's control. See the [testing package](../../packages/testing/README.md).

## Testing another platform's boot

Boot a Hono or H3 application with its own factory and pass it to `wrapPlatformApplication()`. The wrapper gives the fixture `handle()`, `get()`, idempotent `close()`, and `Symbol.asyncDispose`. Provider overrides are part of the Elysia builder.

```ts
import { AponiaFactory } from "@aponiajs/platform-hono";
import { wrapPlatformApplication } from "@aponiajs/testing";
import { AppModule } from "../src/app.module.ts";

await using application = wrapPlatformApplication(
  await AponiaFactory.create(AppModule, { logger: false }),
);
const response = await application.handle(new Request("http://localhost/greetings"));
```

The request goes through the Hono application. Assert the response from the fixture's greetings route and let the wrapper close the application at the end of the scope.

## Replacing a provider

Use `overrideProvider(token)` when the test must control a dependency that a real route injects. The builder rewrites provider records across the compiled graph, including those in imported modules, for this fixture only. In this example, the repository reports a missing user and the route under test maps that result to `404`.

```ts
await using application = await createTestApplication(AppModule)
  .overrideProvider(UsersRepository)
  .useValue({ findById: async () => undefined })
  .compile();

const response = await application.handle(new Request("http://localhost/users/missing"));

expect(response.status).toBe(404);
```

| Method                          | Replacement                                                                         |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| `useValue(value)`               | Returns the supplied value for the overridden token.                                |
| `useFactory(factory, inject?)`  | Builds the replacement with the given factory and dependency tokens, once per boot. |
| `useClass(Substitute, inject?)` | Constructs the substitute class with the given dependency tokens.                   |
| `useExisting(otherToken)`       | Resolves the replacement through another token in the graph.                        |

Each method returns the builder. End the chain with `compile()`. Supply `inject` explicitly for factories or classes that need dependencies. Omitting it supplies an empty dependency list. If you override the same token twice, the later override wins.

`overrideGuard()`, `overrideInterceptor()`, and `overrideFilter()` replace providers in the same way. A route-level pipe class is constructed while the route mounts, so `overridePipe()` rewrites the pipe entries in the compiled route plan. Supply a replacement class or instance. `useFactory` and `useExisting` fail for a route-level pipe with `INVALID_PIPE`.

If the token is absent from the graph, `compile()` rejects with `AponiaError` code `MISSING_PROVIDER` and details containing `token`. This catches a misnamed override before a test reaches the real dependency.

## Asserting validation

Send an invalid request to verify that the schema rejects it before the handler runs. This test uses the same route as the creation example and assumes its name schema rejects a one-character name.

```ts
const rejected = await application.handle(
  new Request("http://localhost/users", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "A" }),
  }),
);

expect(rejected.status).toBe(422);
```

See [Validation](../learn/07-validation.md) for the route schema contract.

## Asserting failures

Assert a bootstrap failure on the factory call. Match the structured `AponiaError.code` so the assertion follows the public contract if diagnostic wording changes.

```ts
await expect(AponiaFactory.create(BrokenModule, { logger: false })).rejects.toMatchObject({
  code: "MISSING_PROVIDER",
});
```

See the [dependency injection guide](./dependency-injection.md) for graph and container errors.

Assert an HTTP failure on the response. The example below assumes the users controller returns a Problem Details response for a missing user. Check the status, media type, and fields the endpoint promises.

```ts
const response = await application.handle(new Request("http://localhost/users/missing"));

expect(response.status).toBe(404);
expect(response.headers.get("content-type")).toBe("application/problem+json");
expect(await response.json()).toEqual({
  type: "about:blank",
  title: "Not Found",
  status: 404,
  detail: "The requested user does not exist.",
  code: "USER_NOT_FOUND",
});
```

See [Errors](../learn/11-errors.md) for factories and custom fields.

## Unit testing a service

For a service method whose result is independent of the framework, construct the service and call the method. This test creates a user and confirms the service returns the stored record.

```ts
import { expect, test } from "bun:test";
import { UserService } from "./user.service.ts";

test("stores a created user", () => {
  const service = new UserService();
  const created = service.create("Ada");

  expect(service.findOne(created.id)).toEqual(created);
});
```

A controller can also be constructed with a stub service for a method-level test. Use a compiled fixture and `handle()` when the behavior under test includes routing, parameter binding, validation, or response mapping.

## Testing modules with `Test.createTestingModule`

Use `Test.createTestingModule()` to exercise dependency injection across modules before mounting HTTP. Provide module metadata or a root module class and call `compile()`. The fixture below imports `UsersModule`, replaces its database dependency, and reads `UsersService` from the resulting graph. It assumes `UsersModule` provides `UsersService` and that the service's `findAll()` uses `DatabaseService.query()`.

```ts
import { expect, test } from "bun:test";
import { Test, type TestingModule } from "@aponiajs/testing";
import { UsersModule } from "../src/users/users.module.ts";
import { UsersService } from "../src/users/users.service.ts";
import { DatabaseService } from "../src/database/database.service.ts";

test("finds users with stubbed database", async () => {
  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [UsersModule],
  })
    .overrideProvider(DatabaseService)
    .useValue({ query: () => [{ id: "1", name: "Ada" }] })
    .compile();

  try {
    const service = moduleRef.get(UsersService);
    expect(await service.findAll()).toEqual([{ id: "1", name: "Ada" }]);
  } finally {
    await moduleRef.close();
  }
});
```

| Method                                        | Behavior                                                                                                                                |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `moduleRef.get(token)`                        | Resolves a provider synchronously. A token registered only as a controller raises `MISSING_PROVIDER`.                                   |
| `moduleRef.resolve(token, context?)`          | Resolves asynchronously, including scoped providers.                                                                                    |
| `moduleRef.createAponiaApplication(options?)` | Mounts HTTP on the compiled container. Routes and `moduleRef.get(token)` use the same singleton instances, including factory overrides. |
| `moduleRef.close()`                           | Closes the mounted application or tears down the module alone. Closing both handles runs teardown once.                                 |

By default, `createAponiaApplication()` resolves after mounting routes and running startup hooks. The native Elysia object can then handle requests. Pass `prefix` in the options to set the route prefix during that mount.

To configure the application through surface methods before the first mount, pass `{ deferInit: true }`, configure the surface, and call `await app.init()`. For example, call `app.setGlobalPrefix("/api")` before `init()` to mount a users route at `/api/users`. The first `app.handle()` or `app.listen()` also initializes a deferred application. Call `init()` before using the native Elysia object directly. `app.get(token)` is available before initialization and returns the same singleton as `moduleRef.get(token)` when both can resolve that token.

Compile a separate module for each independent application. Each compiled module owns one mounted application. Before startup hooks begin, you can retry eager creation with corrected options, or correct a deferred application's surface configuration and retry `app.init()`. Once startup hooks have begun, close a failed fixture and compile a new one. Closing a failed mount tears down controllers that were already constructed. It skips construction of the remaining controllers.

Use `.setLogger(logger)` when providers compiled before the mount need an exact `LOGGER` instance. The application's `logger` option takes precedence for new injections after mount. Without `.setLogger()`, compiled providers receive a forwarding logger that discards output before mount and forwards it afterward. `.setLogger()` supplies a fixed reference to those providers, so a later replacement affects only subsequent lookups.

For routing tests, send a `Request` through `app.handle()`. See [Migrating from NestJS](./migrating-from-nest.md#testing) for the corresponding testing APIs.

## Testing a WebSocket gateway

Open a listener when a test needs to exercise a WebSocket upgrade. The kit's `listen()` binds port `0` so the operating system assigns a free port at bind time. The example opens a connection to `/events`, sends a named message, and asserts the reply envelope.

```ts
import { expect, test } from "bun:test";
import { createTestApplication } from "@aponiajs/testing";
import { AppModule } from "../src/app.module.ts";

test("echoes a gateway message", async () => {
  const application = await createTestApplication(AppModule).compile();
  let socket: WebSocket | undefined;

  try {
    const server = await application.listen();
    socket = new WebSocket(`${server.webSocketUrl}/events`);

    await new Promise<void>((resolve) => {
      socket?.addEventListener("open", () => resolve(), { once: true });
    });

    const response = new Promise<MessageEvent>((resolve) => {
      socket?.addEventListener("message", resolve, { once: true });
    });

    socket.send(JSON.stringify({ event: "events.echo", data: "hello" }));

    expect(JSON.parse(String((await response).data))).toEqual({
      event: "events.echo",
      data: "hello",
    });
  } finally {
    socket?.close();
    await application.close();
  }
});
```

`server.url` and `server.webSocketUrl` address the same bound port with `http://` and `ws://` respectively. For unit tests that only inspect the gateway declaration, use the frozen metadata getters. See [WebSocket Gateways](../platforms/websockets.md).

## Without the test kit

Use `AponiaFactory.create()` directly when an HTTP test can boot the module as written. Set `logger: false` to keep startup messages out of the test report. The factory's `handle()` method also works without a listener.

```ts
import { expect, test } from "bun:test";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "../src/app.module.ts";

test("creates a user", async () => {
  const application = await AponiaFactory.create(AppModule, { logger: false });

  const response = await application.handle(
    new Request("http://localhost/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Ada" }),
    }),
  );

  expect(response.status).toBe(200);
});
```

Call `application.close()` after a test binds a listener. Closing terminates active connections by default. Use `application.close(false)` for caller-managed draining. Call `close()` even in a test driven by `handle()` if the fixture must release provider resources or verify shutdown hooks. See [Lifecycle](./lifecycle.md).

To substitute a dependency without the builder, supply it when constructing the controller or service, or declare a test module with the desired bindings.

## Escape hatches

Use `application.application.getNativeApplication()` to inspect native Elysia state or plugin decorators on a test fixture.

```ts
await using application = await createTestApplication(AppModule).compile();
const native = application.application.getNativeApplication();

expect(native.store).toBeDefined();
```

Use `configureNative` on the factory to configure Elysia before route mounting. The example adds typed native state and reads it after boot.

```ts
const application = await AponiaFactory.create(AppModule, {
  logger: false,
  configureNative: (native) => native.state("version", "test"),
});

expect(application.getNativeApplication().store.version).toBe("test");
```

For Eden Treaty, pass the native application from `createNative()` to `treaty()` to preserve the statically composed route types and call through the application in process.

```ts
import { treaty } from "@elysia/eden";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "../src/app.module.ts";

const app = await AponiaFactory.createNative(AppModule, { logger: false });
const api = treaty(app);
```

See [Eden Treaty](../platforms/eden-treaty.md) for the complete fixture.

## Performance and property evidence

Use `bun run bench` to measure container resolution, routing with a guard, body validation, and an application pipe. The benchmark reports operations per second and closes the application it boots. Add `-- --soak` for a fixed-duration run with concurrent requests that reports failures, throughput, and p50 and p99 latency. Compare releases on the same machine. The default Bun lane checks the benchmark harness shape without imposing a timing floor.

Property tests under `packages/*/src/**/*.property.spec.ts` run in the Bun lane with `fast-check`. They exercise invariants across many inputs and shrink a failure to a small counterexample. Examples include round-tripping encodable microservice envelopes, returning typed errors for arbitrary invalid bytes, preserving token names, and joining route segments into canonical paths. Keep focused cases for exact statuses, response bodies, and error codes.

Run `bun test packages/testing/src/testing-module.spec.ts packages/testing/src/application/test-application.spec.ts` to verify fixture identity, overrides, and teardown. See the [testing package](../../packages/testing/README.md) and the [Testing walkthrough](../learn/15-testing.md).
