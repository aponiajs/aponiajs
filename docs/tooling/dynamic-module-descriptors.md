# Dynamic module descriptors

`aponia build` records dynamic module registrations — `forRoot()`, `forRootAsync()`, `register()`, `registerAsync()`, `forFeature()`, `forFeatureAsync()` — as descriptor data instead of declining the modules that import them. This page states the frozen contract version 1 for that record: the exact field names, shapes, and serialization rules. It serves library authors who need to know whether their registration stays eligible for generated descriptors, and the codegen track that builds a dependency-injection plan from the record without re-parsing source. It deliberately leaves out the runtime lowering of a registration — that is `moduleOptionsProviders` in `@aponiajs/common` — and the route invoker contract, which lives in the CLI reference.

## Contract

A registration is a static method call on a module class — `CacheModule.forRoot({ ... })`, `CacheModule.forRootAsync({ useFactory, inject })`, `DatabaseModule.register({ ... })` — written either inline in an `@Module()` `imports` array or as an exported `const` that array names. The analysis reads the call without running it, and the emitter replays it verbatim in the generated module's `imports` array. The options are descriptor data: a literal is copied as source text, and an async registration is recorded both as that text and as a structured plan, so a build-time reader never has to re-parse the call.

The contract is frozen: a change to a field name, a shape, or a decline code is a contract change, and it MUST be made in the interface, the emitter, this page, and the tests that pin the shape, in one change. The types live in `packages/cli/src/interfaces/dynamic-module-descriptor.interface.ts`. The generated artifact already stamps the framework release that wrote it, and the platform refuses an artifact from another release, so a contract change rides on a release change rather than needing its own version field in the emitted source.

Background, NestJS behavior first: in NestJS, a dynamic module is a plain object with the same properties as a static module plus one extra property, `module` (docs.nestjs.com/fundamentals/dynamic-modules). The method names are conventions, not keywords: `register()` for per-import configuration, `forRoot()` for app-wide configuration, `forFeature()` for feature resources, each with an `Async` counterpart that resolves options through dependency injection. AponiaJS mirrors all of this through `ConfigurableModuleBuilder` and `ModuleAsyncOptions` in `@aponiajs/common`, whose three async arms are `useFactory`, `useClass`, and `useExisting`.

### Recordable registrations

A registration MUST satisfy all of these to be recorded:

| Rule                         | Detail                                                                                                                                                                                                                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One argument                 | The call takes at most one argument. A two-argument call, such as `PluginModule.forRoot(plugin, key)`, declines with `DYNAMIC_OPTIONS_ARITY`.                                                                                                                                                                 |
| Literal sync options         | A synchronous call takes no argument (`form: "empty"`) or one object literal (`form: "literal"`). `forFeature` MAY instead take one factory function (`form: "function"`). Any other argument — a variable, a spread, a computed value — declines with `DYNAMIC_OPTIONS_NOT_LITERAL`.                         |
| Literal async options        | An async call takes one object literal stating exactly one of `useFactory`, `useClass`, or `useExisting`. A missing or non-literal argument declines with `DYNAMIC_ASYNC_OPTIONS_NOT_LITERAL`; no arm declines with `DYNAMIC_ASYNC_ARM_MISSING`; two arms decline with `DYNAMIC_ASYNC_ARM_AMBIGUOUS`.         |
| Copyable factory             | `useFactory` MUST be an arrow or function expression, an identifier, or a property access, or the registration declines with `DYNAMIC_FACTORY_NOT_COPYABLE`.                                                                                                                                                  |
| Importable class or provider | `useClass` MUST name a class (`DYNAMIC_FACTORY_CLASS_NOT_IMPORTABLE`), `useExisting` MUST name a provider (`DYNAMIC_EXISTING_NOT_IMPORTABLE`), and every `inject` token MUST be a readable token (`DYNAMIC_INJECT_TOKEN_NOT_IMPORTABLE`).                                                                     |
| Recordable async imports     | Every `imports` entry of the async options MUST be an identifier or a registration call (`DYNAMIC_ASYNC_IMPORT_NOT_RECORDABLE`).                                                                                                                                                                              |
| `const` bindings only        | A registration bound to a name MUST be a top-level `const`. A `let` or a `var` can be reassigned after the registration ran, so its initializer is not necessarily the value the application imports, and it is not recorded.                                                                                 |
| Resolvable binding           | An `imports` entry that names a binding MUST import that name from the file that binds it. A name the file never imports declines with `DYNAMIC_REGISTRATION_NOT_IMPORTABLE`; two bindings under one name, or a binding sharing its name with a module class, declines with `DYNAMIC_REGISTRATION_AMBIGUOUS`. |

### Serialization rules

1. Options are copied verbatim as source text, never evaluated and never re-serialized from a value. The generated module therefore builds the same options value the application wrote, through the same call.
2. Every name the copied text reads MUST resolve through the declaring file's own imports or exports — the one rule in `generation/source-imports.ts`. A name it cannot resolve declines the importing module with `DYNAMIC_OPTIONS_UNREADABLE`; it is never guessed.
3. The generated source replays the call — `<ModuleClass>.<method>(<options>)` — placed in the importing module's `imports` array. The runtime lowers the returned `DynamicModule` exactly as it lowers one the decorators produced.
4. `import.meta` in recorded options declines the module with `DYNAMIC_OPTIONS_UNREADABLE`: it resolves against the generated file's location, not the file that wrote it, so copying it would change its meaning whenever the two files sit in different directories.
5. Async `imports` inside the recorded options are replayed as the module class references the application wrote, not as descriptor constants. The dependency-injection plan lowers them: a bare identifier becomes a module import, and a registration call becomes the nested plan for the binding it matches by exact source text, resolved through the recorded bindings; an entry that matches no binding declines the whole plan. An inline registration call bound to no `const` is not lowered [open] — the emitter still replays it verbatim.
6. A closed set of ambient globals MAY be read without an import, because the runtime itself provides them and no file imports them: `Bun`, `process`, `console`, `URL`, `URLSearchParams`, `JSON`, `Math`, `Object`, `Array`, `ArrayBuffer`, `String`, `Number`, `Boolean`, `BigInt`, `Symbol`, `Date`, `RegExp`, `Error`, `TypeError`, `RangeError`, `Map`, `Set`, `WeakMap`, `WeakSet`, `Promise`, `TextEncoder`, `TextDecoder`, `Response`, `Request`, `Headers`, `fetch`, `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`, `queueMicrotask`, `structuredClone`, `crypto`, `Buffer`, `performance`, `globalThis`, `Intl`, `Reflect`, `Proxy`. A name the owning file itself imports or exports is never treated as ambient — the file's binding wins. One documented limitation: a module-private binding that shadows one of these names is not detected.
7. Every record this contract describes is frozen, in declaration order, and every decline carries a code — never a bare reason, and never silence.

### Shapes

`AnalyzedDynamicModuleRegistration` is the record for one call:

| Field           | Type                                       | Meaning                                                                                                                       |
| --------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `moduleClass`   | `string`                                   | The module class the call hangs off, exactly as written, for example `CacheModule`.                                           |
| `method`        | `DynamicRegistrationMethod`                | `forRoot` \| `forRootAsync` \| `register` \| `registerAsync` \| `forFeature` \| `forFeatureAsync`.                            |
| `kind`          | `DynamicRegistrationKind`                  | `"sync"` or `"async"`.                                                                                                        |
| `source`        | `string`                                   | The call's exact text — `CacheModule.forRoot({ ttlMs: 60000 })` — which is what the emitter writes into the generated module. |
| `sync`          | `AnalyzedDynamicSyncOptions \| undefined`  | Set exactly when `kind` is `"sync"` and the registration is recordable.                                                       |
| `async`         | `AnalyzedDynamicAsyncOptions \| undefined` | Set exactly when `kind` is `"async"` and the registration is recordable.                                                      |
| `declineCode`   | `DynamicModuleDeclineCode \| undefined`    | Set exactly when the registration is not recordable.                                                                          |
| `declineReason` | `string \| undefined`                      | Why the registration could not be recorded, or `undefined` when it is recordable.                                             |

`AnalyzedDynamicSyncOptions` carries `form: "empty" | "literal" | "function"` and `options: string | undefined` — the argument's exact text, or `undefined` when `form` is `"empty"`.

`AnalyzedDynamicAsyncOptions` carries the whole object literal's exact text in `options`, plus the same object parsed: `arm: "useFactory" | "useClass" | "useExisting"`, `factory: string | undefined`, `factoryClass: string | undefined`, `existing: string | undefined`, `inject: readonly AnalyzedToken[]`, and `imports: readonly string[]`. Exactly one of `factory`, `factoryClass`, and `existing` is set, matching `arm`. `inject` applies to the `useFactory` arm only and is empty otherwise. `imports` names the modules the async options resolve against, as the expression texts the application wrote, in declaration order.

`AnalyzedDynamicModuleBinding` carries `name: string` — the `const` name the importing module writes — and `registration: AnalyzedDynamicModuleRegistration`. The binding is recorded whether or not its file exports it: the emitter replays the registration's call rather than importing the `const`, so an unexported binding is still replayable.

`AnalyzedModuleEntry.registration` is set on a module entry only when its `imports` contain a registration call, and `AnalyzedModuleDescriptors.dynamicModules` lists every binding the analysis read. `countDescriptorCoverage` in `packages/cli/src/generation/build-project-analysis.ts` counts a route as covered when any module declaring it was emitted, and reports `totalRoutes`, `coveredRoutes`, `coverage`, `coveredModules`, and `uncoveredRoutes`.

### How the invoker and DI plan read a recorded registration

The generated source form is what the runtime consumes: replaying the call returns a `DynamicModule` whose providers the platform lowers normally. The analysis form is what a build-time dependency-injection planner consumes, without re-parsing:

| Record                                       | DI plan                                                                                                                                                                                                                                                          |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sync, `form: "literal"`                      | The options provider is the literal value, as if `provideValue(MODULE_OPTIONS_TOKEN, <options>)` had been written; `sync.options` is that literal's exact text.                                                                                                  |
| Sync, `form: "empty"`                        | The registration takes no options; the generated call has no argument.                                                                                                                                                                                           |
| Sync, `form: "function"` (`forFeature` only) | `sync.options` is the factory function's exact text, called with the configuration it reads.                                                                                                                                                                     |
| Async, `arm: "useFactory"`                   | The options provider is a factory over `async.inject` (each an `AnalyzedToken`, in order) calling `async.factory`. A factory that returns a Promise is awaited before the options are validated, exactly as `moduleOptionsProviders` does in `@aponiajs/common`. |
| Async, `arm: "useClass"`                     | The container constructs `async.factoryClass` and asks it through its factory method (`create` by default) for the options; the class is itself a provider.                                                                                                      |
| Async, `arm: "useExisting"`                  | The container asks the existing provider `async.existing` through the same factory method, and registers no second instance.                                                                                                                                     |

Async `imports` lower in the plan as well: a bare identifier becomes a
module import, and a registration call becomes the nested plan for the
binding whose `registration.source` matches the call's exact text, resolved
through the recorded bindings with cycles declined. An entry that matches no
binding declines the whole plan. An inline registration call bound to no
`const` is not lowered [open] — the emitter still replays it verbatim.

### Security: options are replayed verbatim

A descriptor copies `forRoot` option source text verbatim, including any
secret literal present in the source — for example, a JWT secret written
inline in the options object. The generated module replays that text, and
the DI plan carries it as data, exactly as the descriptor does. Never put a
real secret in `forRoot` options: read it from the environment or a secret
store and pass the reference instead. The framework makes this no worse: no
builder, adapter, or log line in this track writes option text into any new
surface — the plan builder and the CLI adapter log nothing.

## Example

A literal registration and an async registration, both recorded:

```typescript
import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";
import { ConfigModule } from "@aponiajs/config";
import { CACHE_TTL } from "./tokens.ts";

@Module({
  imports: [
    CacheModule.forRoot({ ttlMs: 60000, isGlobal: true }),
    CacheModule.forRootAsync({
      imports: [ConfigModule],
      inject: [CACHE_TTL],
      useFactory: (ttl: number) => ({ ttlMs: ttl }),
    }),
  ],
})
export class AppModule {}
```

The generated module replays both calls in its `imports` array. A registration held in a `const` is replayed the same way — the generated module never imports the `const` itself:

```typescript
// infrastructure.ts
import { DatabaseModule } from "@aponiajs/database";

export const databaseModule = DatabaseModule.register({ database: { url: ":memory:" } });
```

```typescript
// app.module.ts
import { Module } from "@aponiajs/common";
import { databaseModule } from "./infrastructure.ts";

@Module({ imports: [databaseModule] })
export class AppModule {}
```

The reference application (`examples/reference`) registers its database, auth, and queue modules exactly this way, and `aponia build` covers all five of its routes from generated descriptors.

## Failure behavior

A registration the build cannot record declines the importing module, never silently. The build prints a `DECLINED` line carrying the code, and the module keeps booting from its decorators — the application still runs, without the descriptor optimization for that module. A module that imports a declined module is omitted as well, because a generated module cannot name a declaration it does not hold.

| Code                                   | When it appears                                                                                                   | What to do                                                                                                                                                          |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DYNAMIC_OPTIONS_ARITY`                | The call declares more than one argument.                                                                         | Call the registration with one options argument, or split the extra argument into a provider.                                                                       |
| `DYNAMIC_OPTIONS_NOT_LITERAL`          | The sync options argument is not an object literal (and, for `forFeature`, not a factory function either).        | Write the object literal inline, or bind it to an exported `const`.                                                                                                 |
| `DYNAMIC_OPTIONS_UNREADABLE`           | A name the recorded options read cannot be imported into the generated module, or the options read `import.meta`. | Import every name the options read, or move the value into an imported module. For `import.meta`, resolve the path in the owning file and pass the resulting value. |
| `DYNAMIC_ASYNC_OPTIONS_NOT_LITERAL`    | The async options argument is missing or is not an object literal.                                                | Pass one object literal to the async registration.                                                                                                                  |
| `DYNAMIC_ASYNC_ARM_MISSING`            | The async options state none of `useFactory`, `useClass`, or `useExisting`.                                       | Add exactly one arm.                                                                                                                                                |
| `DYNAMIC_ASYNC_ARM_AMBIGUOUS`          | The async options state more than one arm.                                                                        | Keep exactly one arm.                                                                                                                                               |
| `DYNAMIC_FACTORY_NOT_COPYABLE`         | `useFactory` is not an arrow or function expression, an identifier, or a property access.                         | Write the factory as one of those forms.                                                                                                                            |
| `DYNAMIC_FACTORY_CLASS_NOT_IMPORTABLE` | `useClass` is not an identifier or a property access naming a class.                                              | Name the factory class directly.                                                                                                                                    |
| `DYNAMIC_EXISTING_NOT_IMPORTABLE`      | `useExisting` is not an identifier or a property access naming a provider.                                        | Name the existing provider directly.                                                                                                                                |
| `DYNAMIC_INJECT_TOKEN_NOT_IMPORTABLE`  | `inject` is not an array literal of readable tokens.                                                              | List the tokens as an array literal of importable names.                                                                                                            |
| `DYNAMIC_ASYNC_IMPORT_NOT_RECORDABLE`  | An `imports` entry of the async options is not an identifier or a registration call.                              | List modules and registration calls only.                                                                                                                           |
| `DYNAMIC_REGISTRATION_NOT_IMPORTABLE`  | An `imports` entry names a recorded registration the importing file does not import.                              | Import the binding name from the file that binds it.                                                                                                                |
| `DYNAMIC_REGISTRATION_AMBIGUOUS`       | Two recorded registrations share one name, or a registration shares its name with a module class.                 | Rename one of the bindings.                                                                                                                                         |

Every decline reason is prefixed with its code in square brackets, for example `[DYNAMIC_OPTIONS_NOT_LITERAL] ...`. Decline reasons are never matched on as text; match on the code.

## Verification

```bash
bun test packages/cli/src/reference-aot-coverage.spec.ts
bun test packages/cli/src/generation/module-descriptors.spec.ts packages/cli/src/generation/descriptor-emitter.spec.ts
bun run check
```

The first command asserts the contract against the real reference application: all five routes covered from generated descriptors, and the application booted from those descriptors answering exactly as one booted from its decorated classes. [Aponia CLI](./cli.md) [Authoring a library](./libraries.md) [Authoring a plugin package](./plugin-packages.md) [`@aponiajs/cli`](../../packages/cli/README.md)
