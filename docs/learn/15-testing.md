# 15 · Testing

**Use when:** you need to verify a route without opening a port.

To verify a route with known provider state, boot the application and send it a Web `Request` in the test process. This exercises the real module graph, container, and route without opening a port.

Save this standalone module in `test/fixtures/users.module.ts`. The controller reads a list from an injected repository. The methods on the repository let the test seed the data and verify that the route reads from the same instance.

```ts
import { Controller, Get, Injectable, Module } from "@aponiajs/common";

@Injectable()
export class UsersRepository {
  #names: string[] = [];

  add(name: string): void {
    this.#names.push(name);
  }

  list(): readonly string[] {
    return this.#names;
  }
}

@Controller("users")
class UsersController {
  constructor(readonly repository: UsersRepository) {}

  @Get()
  list(): readonly string[] {
    return this.repository.list();
  }
}

@Module({ providers: [UsersRepository], controllers: [UsersController] })
export class AppModule {}
```

Create `test/users.spec.ts`. This first test boots the module directly and verifies that the route starts with an empty list. `handle()` returns a `Response`, so the test can assert both the status and the body.

```ts
import { expect, test } from "bun:test";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./fixtures/users.module.ts";

test("returns an empty list before any users have been added", async () => {
  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    const response = await application.handle(new Request("http://localhost/users"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  } finally {
    await application.close();
  }
});
```

## Three habits

- Send requests through `application.handle()` to exercise the route's public behavior.
- When bootstrap fails with `AponiaError`, assert its `code` and any structured details the caller needs.
- Set `logger: false` for a direct boot unless the test reads logs. Close each application so shutdown hooks can run.

## Test kit

Install `@aponiajs/testing` with `bun add --dev @aponiajs/testing`. Use `Test.createTestingModule()` when you need to inspect or seed a provider and then make an HTTP assertion. Declare the override before calling `compile()`. Compilation initializes the overridden provider graph. `createAponiaApplication()` mounts its routes and runs startup hooks on that same container.

Save this as `test/users-override.spec.ts`. The factory seeds a repository with `Ada`. The test adds `Lin` through the compiled module before mounting the application. Both names must appear in the response. If the application built a second repository, it would lose `Lin`.

```ts
import { expect, test } from "bun:test";
import { Test } from "@aponiajs/testing";
import { AppModule, UsersRepository } from "./fixtures/users.module.ts";

test("uses the compiled repository in the HTTP route", async () => {
  const moduleRef = await Test.createTestingModule(AppModule)
    .overrideProvider(UsersRepository)
    .useFactory(() => {
      const repository = new UsersRepository();
      repository.add("Ada");
      return repository;
    })
    .compile();

  try {
    const repository = moduleRef.get(UsersRepository);
    repository.add("Lin");

    const app = await moduleRef.createAponiaApplication();
    expect(app.get(UsersRepository)).toBe(repository);
    const response = await app.handle(new Request("http://localhost/users"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(["Ada", "Lin"]);
  } finally {
    await moduleRef.close();
  }
});
```

Each compiled module owns one application. Closing the module closes its application, and both handles share one idempotent teardown. Compile another module for an independent boot. Overrides apply to the compiled provider graph, so the root module class stays reusable. `compile()` rejects with `MISSING_PROVIDER` if no reachable module provides the override token.

For an HTTP-only test, `createTestApplication(AppModule)` also accepts provider overrides and returns an application when you call `compile()`. Bun still supplies `test` and `expect` in both examples. Run `bun test test/users.spec.ts test/users-override.spec.ts` to verify the two cases.

## In this repository

The framework's Bun tests live in `packages/*/src/**/*.spec.ts`. The Vite+ conformance lane uses `packages/*/test/*.conformance.ts`. New framework behavior normally needs a case in each. Use `bun test` for iteration. Run `bun run check`, `bun run test:coverage`, and `bun run test:vite-plus` before submitting. For the other test lanes, WebSocket tests, and teardown after a failed mount, see the [testing guide](../build/testing.md) and the [test kit README](../../packages/testing/README.md).

**Previous** [14 · Devtools](./14-devtools.md) · **Next** [16 · Releasing](./16-releasing.md)
