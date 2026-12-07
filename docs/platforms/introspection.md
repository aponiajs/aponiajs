# Inspecting an Application

Use `inspectAponiaApplication` when a build script or editor needs to list an
Elysia application's modules, providers, compiled routes, or gateways.
Inspection compiles the root module and returns plain data without constructing
providers or opening a listener.

The example below prints the module IDs and one entry for each compiled HTTP
route. A controller with `@Get()` at `/health` contributes `GET /health`.

```ts
import { inspectAponiaApplication } from "@aponiajs/platform-elysia";
import { AppModule } from "../src/app.module.ts";

const inspection = inspectAponiaApplication(AppModule);

console.log(inspection.modules.map((module) => module.id));
console.log(inspection.routes.map((route) => `${route.method} ${route.path}`));
```

## In a generated application

An application created with `aponia new` includes an inspection script. Run it
from the generated application directory. The first command prints a readable
summary. Use `--json` when another program needs the full result.

```bash
bun run inspect
bun run inspect --json
```

## Resolving the graph the application boots from

If the application supplies a generated descriptor artifact at boot, pass that
artifact to inspection too. Both calls select the root graph using the same
rules. The example prints the ID of the selected root module.

```ts
import { inspectAponiaApplication } from "@aponiajs/platform-elysia";
import { AppModule } from "../src/app.module.ts";
import { moduleDescriptorArtifact } from "../src/descriptors.generated.ts";

const inspection = inspectAponiaApplication(AppModule, {
  descriptors: moduleDescriptorArtifact,
});

console.log(inspection.rootModule); // the id of the declared graph
```

An artifact stamped by another release, missing an entry for the named root, or
holding an invalid root descriptor falls back to the decorated module. To
reflect a configured global prefix in the projected paths, pass the factory's
`prefix` value to inspection as well.

The `logger` option accepts the same shapes as the factory. A level list
creates a logger. With a logger enabled, the selectors can report the graph
choice and the invoker verdict. Omitting the logger or passing `false` keeps
inspection silent. The generated script passes `false` to keep `--json` output
machine-readable.

## What it returns

The result contains the selected root ID, module and route projections, gateway
plans, and build artifact information.

```ts
interface AponiaApplicationInspection {
  readonly rootModule: string;
  readonly modules: readonly AponiaModuleInspection[];
  readonly routes: readonly AponiaRouteInspection[];
  readonly gateways: readonly AponiaGatewayInspection[];
  readonly invokers: {
    readonly accepted: boolean;
    readonly reason: string | undefined;
  };
  readonly artifacts: {
    readonly invokers: string | null;
    readonly descriptors: string | null;
  };
}
```

| Field       | What to read from it                                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modules`   | IDs, configured dynamic `instanceId` values, import IDs, controller names, providers and their dependency token names, and exported token names.                                |
| `routes`    | Method, mounted path, owning module and controller, handler name, and each bound parameter's index, kind, and optional property name.                                           |
| `gateways`  | Owning module, provider token name, canonical path, and subscribed events.                                                                                                      |
| `invokers`  | Whether bootstrap would accept the supplied invoker artifact and the reason when available. Pass the same `invokers` option as at boot. Omitting it reports an absent artifact. |
| `artifacts` | The framework version stamped on each adopted artifact. An absent or declined artifact is `null`.                                                                               |

## What it guarantees

- Inspection compiles the graph without calling provider factories, provider
  constructors, or controller constructors. You can inspect modules whose
  providers open connections when instantiated.
- The result is deeply frozen and JSON-serializable. It contains plain values
  in place of functions, instances, validators, and raw symbols. Symbol module
  identities and symbol handler keys render as `Symbol(description)`.
- Repeated inspections of the same root and options produce deeply equal
  results. Modules follow graph order, with each import before its importer.
  Providers and gateway events keep declaration order. Routes sort by path,
  method, controller, handler, and module. Gateways sort by canonical path.

## What it does not include

`controller` and `defineController` callbacks need a controller instance and a
native application to register routes. Inspection lists those controllers in
their modules and leaves their routes out of the projection. Native plugin
routes and health probes also mount outside the compiled controller plans.

To see the complete route table, boot the application and read the native
instance. This invokes the application's provider factories and route
registration callbacks. Close the application after reading the table.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "../src/app.module.ts";

const application = await AponiaFactory.create(AppModule, { logger: false });
const mounted = application
  .getNativeApplication()
  .routes.map((route) => `${route.method} ${route.path}`);

console.log(mounted);
await application.close();
```

## Failures

An invalid graph raises the same `AponiaError` code as bootstrap's compilation
step. Read the code to distinguish `MODULE_CYCLE`, `INVALID_MODULE`,
`AMBIGUOUS_PROVIDER`, `DUPLICATE_WEBSOCKET_GATEWAY`, or `UNSUPPORTED_CONTROLLER`.
See [Dependency injection](../build/dependency-injection.md) for the error
contracts.

Run `bun test packages/platform-elysia/src/inspection/inspection.spec.ts` to
verify inspection output and failure behavior.

[Elysia adapter README](../../packages/platform-elysia/README.md) ·
[Devtools](../learn/14-devtools.md)
