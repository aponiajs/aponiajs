# 10 · Lifecycle

**Use when:** a provider's setup or teardown has to run in step with the application.

A provider may need to open a resource before the application accepts requests and release it at shutdown. Lifecycle hooks let the application call the provider at those points.

Register the service as a singleton [provider](./04-providers-and-injection.md). The framework calls its hook methods by name and awaits any promise they return. The optional interfaces let TypeScript check each method's signature.

The lifecycle example uses a boolean to make startup visible to a controller. `onModuleInit` sets it during bootstrap. `onApplicationShutdown` records shutdown after the application has stopped. A cache service could warm its cache and flush it at the same points.

```ts
import { Injectable, type OnApplicationShutdown, type OnModuleInit } from "@aponiajs/common";

export const announcements: string[] = [];

@Injectable()
export class AppService implements OnModuleInit, OnApplicationShutdown {
  #started = false;

  onModuleInit(): void {
    this.#started = true;
    announcements.push("onModuleInit");
  }

  onApplicationShutdown(): void {
    announcements.push("onApplicationShutdown");
  }

  record(): { started: boolean } {
    return { started: this.#started };
  }
}
```

| Hook                        | When to use it                                                                                       |
| --------------------------- | ---------------------------------------------------------------------------------------------------- |
| `onModuleInit`              | Prepare a resource after providers and controllers are instantiated.                                 |
| `onApplicationBootstrap`    | Run a startup step that needs every route and gateway to be mounted, before the application listens. |
| `beforeApplicationShutdown` | Prepare for shutdown when `close()` starts, before it stops any open listener.                       |
| `onModuleDestroy`           | Dispose of module resources after the server has stopped.                                            |
| `onApplicationShutdown`     | Finish cleanup after module destruction.                                                             |

A startup hook that throws rejects the boot with the thrown error. During shutdown, the system logger reports a thrown error and the remaining hooks still run.

Run `bun run example:lifecycle` and open `http://localhost:3090/lifecycle/record`. The route returns `{ "started": true }` on the first request. To verify shutdown, run `bun test ./examples/lifecycle/test/lifecycle.e2e-spec.ts`. The test calls `close()` and checks that both hooks ran in order. For graph order and signal handling, see the [lifecycle guide](../build/lifecycle.md) and the [common package](../../packages/common/README.md).

**Previous** [09 · Files](./09-files.md) · **Next** [11 · Errors](./11-errors.md)
