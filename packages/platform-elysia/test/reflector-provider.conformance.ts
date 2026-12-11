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
import { AponiaFactory } from "../src/index.ts";

type VitePlusTest = typeof import("vite-plus/test");

declare const test: VitePlusTest["test"];
declare const expect: VitePlusTest["expect"];

const Roles = (...roles: readonly string[]) => SetMetadata("roles", roles);

// Extends `RolesGuard` so the boot-time authorization check recognizes it as
// the guard that enforces the `@Roles()` declarations below; its own
// `canActivate` keeps the test's admin/editor answers.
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
}

@Module({
  controllers: [ReflectorController],
  providers: [RoleGuard],
})
class ReflectionModule {}

test("the Vite+ lane resolves Reflector without a module registering it", async () => {
  const application = await AponiaFactory.create(ReflectionModule, { logger: false });

  try {
    expect(application.get(Reflector)).toBeInstanceOf(Reflector);
    expect((await application.handle(new Request("http://localhost/reflector/admin"))).status).toBe(
      200,
    );
    expect(
      (await application.handle(new Request("http://localhost/reflector/editor"))).status,
    ).toBe(403);
  } finally {
    await application.close();
  }
});
