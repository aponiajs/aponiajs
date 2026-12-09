import { describe, expect, test } from "bun:test";
import {
  Controller,
  Get,
  Injectable,
  Module,
  Reflector,
  RolesGuard,
  SetMetadata,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from "@aponiajs/common";
import { AponiaFactory } from "./index.ts";

const Roles = (...roles: readonly string[]) => SetMetadata("roles", roles);

/**
 * A guard that reads route metadata through a `Reflector` it never registers.
 * It extends `RolesGuard` so the boot-time authorization check recognizes it
 * as the guard that enforces the `@Roles()` declarations below; its own
 * `canActivate` keeps the test's admin/editor/open answers.
 */
@Injectable()
class RoleGuard extends RolesGuard implements CanActivate {
  // The guard reads "roles" metadata, so it states that here: the boot
  // refuses a route whose authorization metadata no guard declares it reads.
  static readonly authorizationMetadata = ["roles"] as const;

  constructor(readonly reflector: Reflector) {
    super(reflector);
  }

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<readonly string[]>("roles", [
      context.getHandler(),
      context.getClass(),
    ]);
    return roles === undefined || roles.includes("admin");
  }
}

@Controller("reflector")
@UseGuards(RoleGuard)
class ReflectorController {
  @Get("admin")
  @Roles("admin")
  admin(): { ok: boolean } {
    return { ok: true };
  }

  @Get("editor")
  @Roles("editor")
  editor(): { ok: boolean } {
    return { ok: true };
  }

  @Get("open")
  open(): { ok: boolean } {
    return { ok: true };
  }
}

@Module({
  controllers: [ReflectorController],
  providers: [RoleGuard],
})
class ReflectionModule {}

describe("Reflector as a predefined provider", () => {
  test("a guard resolves Reflector without a module registering it", async () => {
    const application = await AponiaFactory.create(ReflectionModule, { logger: false });

    try {
      expect(application.get(Reflector)).toBeInstanceOf(Reflector);

      const admin = await application.handle(new Request("http://localhost/reflector/admin"));
      expect(admin.status).toBe(200);

      const editor = await application.handle(new Request("http://localhost/reflector/editor"));
      expect(editor.status).toBe(403);

      const open = await application.handle(new Request("http://localhost/reflector/open"));
      expect(open.status).toBe(200);
    } finally {
      await application.close();
    }
  });
});
