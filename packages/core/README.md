# @aponiajs/core

[![npm](https://img.shields.io/npm/v/%40aponiajs%2Fcore)](https://www.npmjs.com/package/@aponiajs/core)

```bash
bun add @aponiajs/core@alpha @aponiajs/common@alpha
```

The Aponia dependency injection and module runtime:

- deterministic module graph compilation with actionable diagnostic hints;
- explicit module imports and provider exports;
- global modules (`@Global()`) providing app-wide visible providers;
- value, factory, class, and alias providers;
- full provider lifetimes (`Scope.DEFAULT`, `Scope.REQUEST`, `Scope.TRANSIENT`);
- circular dependency resolution via `forwardRef()`;
- stable diagnostics for invalid graphs, dependency cycles, and scope hierarchy;
- shared HTTP enhancer resolution, including request-scoped `APP_GUARD`
  registrations resolved in the module that declares them.

Most HTTP applications receive this package through
`@aponiajs/platform-elysia`. Install it directly when building a platform
adapter or using the container without HTTP.

## Use the container without HTTP

Module definitions are plain descriptors from `@aponiajs/common`;
`createContainer()` compiles the module graph from a root definition and
returns the container. Graph validation runs eagerly, before any instance
exists: duplicate module identity, import cycles, duplicate tokens, and
unresolvable dependencies fail with an `AponiaError` naming the invalid
declaration.

```ts
import { createToken, defineModule, provideFactory } from "@aponiajs/common";
import { createContainer } from "@aponiajs/core";

const GREETING = createToken<string>("greeting");

const AppModule = defineModule({
  id: "app",
  providers: [provideFactory(GREETING, [] as const, () => "hello")],
  exports: [GREETING],
});

const container = createContainer(AppModule);
const greeting = container.get(GREETING); // "hello"
```

`container.get(token)` enforces root-module visibility: the token must be
provided by the root module or exported by one of its imports. Providers are
instantiated lazily on first resolution and cached according to their scope
(singleton per module, request per request context, transient per
resolution).

## Strict code generation

The shared HTTP bootstrap in this package can run routes from generated
invokers instead of decorated lowering. Platform factories accept
`strictCodegen: true` to require generated coverage for every route: a route
with no generated invoker fails the boot with `UNSAFE_CODE_GENERATION`,
unless `allowDecoratedFallback: true` explicitly opts that application back
into the decorated lowering (the boot then names each route it applies to).
The checker currently passes 26/26 examples, but the global default stays
`false` — flipping it is open for the v2.0.0 cut, so applications opt in
explicitly until then.

[npm package](https://www.npmjs.com/package/@aponiajs/core) ·
[dependency injection guide](../../docs/build/dependency-injection.md) ·
[complete package catalog](../../docs/reference/packages.md)
