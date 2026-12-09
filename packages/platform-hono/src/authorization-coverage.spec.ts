import { expect, test } from "bun:test";
import {
  AponiaError,
  Controller,
  Get,
  Injectable,
  Module,
  RolesGuard,
  Scope,
  SetMetadata,
  UseGuards,
} from "@aponiajs/common";
import { AponiaFactory } from "./index.ts";

const Roles = (...roles: readonly string[]) => SetMetadata("roles", roles);

test("fails the boot when a route declares roles but no guard reads them", async () => {
  @Controller("unguarded")
  class UnguardedController {
    @Roles("admin")
    @Get("admin")
    admin(): string {
      return "admin";
    }
  }

  @Module({ controllers: [UnguardedController] })
  class AppModule {}

  let failure: unknown;
  try {
    await AponiaFactory.create(AppModule, { logger: false });
  } catch (error) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(AponiaError);
  expect((failure as AponiaError).code).toBe("INVALID_CONFIGURATION");
  expect((failure as AponiaError).details).toMatchObject({
    controller: "UnguardedController",
    handler: "admin",
    metadata: "roles",
  });
});

test("boots a request-scoped controller whose route declares roles and RolesGuard reads them", async () => {
  @Controller("scoped")
  @UseGuards(RolesGuard)
  @Injectable({ scope: Scope.REQUEST })
  class ScopedController {
    @Roles("admin")
    @Get("admin")
    admin(): string {
      return "admin";
    }
  }

  @Module({ controllers: [ScopedController], providers: [RolesGuard] })
  class AppModule {}

  // A request-scoped controller has no instance at mount time, so the boot
  // reads the handler off the controller class prototype; the check must not
  // fail the boot for want of an instance.
  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    expect((await application.handle(new Request("http://localhost/scoped/admin"))).status).toBe(
      403,
    );
  } finally {
    await application.close();
  }
});

test("boots when a route declares roles and RolesGuard reads them", async () => {
  @Controller("guarded")
  @UseGuards(RolesGuard)
  class GuardedController {
    @Roles("admin")
    @Get("admin")
    admin(): string {
      return "admin";
    }
  }

  @Module({ controllers: [GuardedController], providers: [RolesGuard] })
  class AppModule {}

  const application = await AponiaFactory.create(AppModule, { logger: false });

  try {
    // No user on the request, so the guard refuses — the point is the boot
    // succeeded and the guard runs, rather than the route answering
    // unprotected.
    expect((await application.handle(new Request("http://localhost/guarded/admin"))).status).toBe(
      403,
    );
  } finally {
    await application.close();
  }
});
