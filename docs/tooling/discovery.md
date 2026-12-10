# Discovery

An explorer finds the providers a decorator registered — command handlers,
sagas, scheduled jobs — without re-implementing resolution for each family.
`DiscoveryService` is the one seam that resolves decorator registries
through the container; `DiscoveryModule` makes that seam available to every
module. This page covers the service and the module. It does not cover
enumerating the module graph by metadata key: that needs a graph source the
container provides, and it is a later step.

## The service

`DiscoveryService` resolves through the module-bound `ModuleRef` the
container provides, so a provider visible to the module that injects the
service is visible here, and nothing outside the graph is.

```ts
import { DiscoveryService, Injectable } from "@aponiajs/common";

@Injectable()
export class CqrsExplorer {
  constructor(private readonly discovery: DiscoveryService) {}

  handlers(registry: ReadonlyMap<HandlerClass, HandlerMeta>) {
    return this.discovery.providersWithMeta(registry);
  }
}
```

| Method                        | Behavior                                                                                                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `resolveOptional(token)`      | The instance when the graph provides it, `undefined` when it does not, and never a throw for a miss. A provider that throws while constructing is not a miss; its failure is rethrown unchanged. |
| `providersWithMeta(registry)` | Every class a registry named, in the registry's own order, skipping the classes the boot does not provide, each with its instance and the metadata its decorator recorded.                       |

A class the boot does not provide never appears, so an explorer never
resolves a handler the application never registered.

## The module

Import `DiscoveryModule.forRoot()` once, at the root, and every module
injects `DiscoveryService` without importing anything. The module is global
and exports the one service; two registrations keep independent identities.

```ts
import { DiscoveryModule } from "@aponiajs/common";
import { Module } from "@aponiajs/common";

@Module({ imports: [DiscoveryModule.forRoot()] })
export class AppModule {}
```

A module that wants its own seam keeps declaring `DiscoveryService` as a
provider, as `CqrsModule` does; importing this module is the
application-wide form of the same registration.

## What stays open

Graph enumeration by metadata key — asking the container for every
controller or provider carrying a given metadata key — is not part of this
surface. `ModuleRef` exposes no graph, and the registries decorators keep
are the existing source. That enumeration is a later step, built on a graph
source the container provides.

## Verification

```bash
bun test packages/common/src/discovery packages/core/src/injector/container.spec.ts
```

- [Package README: common](../../packages/common/README.md)
- [Package README: cqrs](../../packages/cqrs/README.md)
