# @aponiajs/nitro

Delivery adapter for Nitro.

> **Superseded by `@aponiajs/platform-h3`.** This package remains a delivery
> adapter: it mounts an application already booted on a platform. New
> applications should boot on the platform package directly.
>
> **Experimental.** Nitro support is experimental while the current Nitro
> release is a release candidate. Boot the application on
> `@aponiajs/platform-h3` when it is meant to run on Nitro.

```bash
bun add @aponiajs/nitro@alpha
```

## Use it

```ts
import { AponiaFactory } from "@aponiajs/platform-h3";
import { AppModule } from "./app.module.ts";
import { toNitroHandler } from "@aponiajs/nitro";

const application = await AponiaFactory.create(AppModule);
export default toNitroHandler(application);
```

Boot on H3 when the application is meant to run on Nitro: Nitro serves an H3
application, so no extra host is needed.

```ts
import { AponiaFactory } from "@aponiajs/platform-h3";
import { AppModule } from "./app.module.ts";
import { toNitroHandler } from "@aponiajs/nitro";

const application = await AponiaFactory.create(AppModule);
export default toNitroHandler(application);
```

The adapter forwards the runtime request to `application.handle`; Aponia's
container, routes, guards, validation, and filters stay in charge of the
response. The runtime owns its own middleware and deployment model.

## Bootstrap

```ts
import { AponiaFactory } from "@aponiajs/platform-h3";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule);
await application.listen(Number(Bun.env.PORT ?? 3000));
```

## Limits

The adapter translates delivery only. WebSockets remain Elysia-only, and the
runtime's own route table or middleware does not replace Aponia guards,
validation, or exception filters. Nitro support is experimental while the current Nitro release is an RC.
