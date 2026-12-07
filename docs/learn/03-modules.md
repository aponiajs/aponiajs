# 03 · Modules

**Use when:** one feature needs its own routes, services, and a boundary around what it shares.

As an application grows, its features need their own routes and services. A module groups the classes that implement one feature and declares the providers it shares with other modules.

Keep the starter's `GET /` route in `AppModule`. From the project root, generate a separate module for users.

```bash
aponia generate module users
```

The CLI creates `src/users/users.module.ts` and adds `UsersModule` to the `imports` array in `src/app.module.ts`. Keep the starter's existing `AppModule` metadata. At startup, the factory begins at `AppModule` and follows its imports to discover the users feature.

Keep the generated module empty for now. The next two chapters add the service and controller in turn. When both files exist, the module will have the shape below. The `controllers` array registers the class that handles HTTP requests. The `providers` array allows the module to supply `UsersService` to that controller. The `exports` array exposes the service to importing modules.

```ts
import { Module } from "@aponiajs/common";
import { UsersController } from "./users.controller.ts";
import { UsersService } from "./users.service.ts";

@Module({
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
```

## Visibility

`UsersController` can use `UsersService` because both belong to `UsersModule`. If a billing service also needs `UsersService`, add `UsersModule` to `BillingModule`'s `imports`. That gives billing access to the providers listed in `UsersModule`'s `exports`.

For shared infrastructure, a module marked with `@Global()` makes its exported providers visible throughout the module graph once the application imports it. See [global modules](../build/dependency-injection.md#global-modules).

The module looks for its own provider first. If it has none and two imports expose different providers under the same token, resolution fails with `AMBIGUOUS_PROVIDER`. Two imports can safely re-export the same underlying provider. See [provider visibility](../build/dependency-injection.md#visibility).

## Validation

Start the generated project with `bun run dev` to check the module wiring. The graph compiler walks imports depth-first and checks declarations before the server listens. If startup fails, read the code on the `AponiaError`.

| Error code           | What to check                                       |
| -------------------- | --------------------------------------------------- |
| `DUPLICATE_MODULE`   | Two definitions claim the same module identity.     |
| `MODULE_CYCLE`       | The imports form an unresolved cycle.               |
| `DUPLICATE_PROVIDER` | One module registers the same provider token twice. |
| `INVALID_EXPORT`     | An exported token cannot be resolved.               |
| `MISSING_PROVIDER`   | A dependency is missing or invisible to the module. |

## Dynamic modules

Some modules need options supplied by the application. A dynamic module registration returns the configured module for use in `imports`. For example, `PluginModule.register(plugin)` lets a module bring a native Elysia plugin into the application. See [native plugin registration](./13-native-plugins.md).

The graph uses `instanceId` first, then `moduleIdentity`, then `id` to identify a definition. Independent configured instances can use distinct identities. `DUPLICATE_MODULE` means two different definitions claim one identity. See [configurable modules](../build/dependency-injection.md#configurable-modules).

[Next · 04 · Providers and injection](./04-providers-and-injection.md)
