import type { AnalyzedToken } from "./module-descriptors.interface.ts";

/**
 * The FROZEN dynamic-module descriptor contract, version 1.
 *
 * This is the contract the Wave B codegen track builds against, and the
 * contract `aponia build` records for every dynamic module registration it
 * can lower. It is frozen in the sense the rest of the framework's contracts
 * are: a change to a field name, a shape, or a decline code is a contract
 * change, and it must be made here, in the emitter that writes the shape, in
 * the documentation (`docs/tooling/dynamic-module-descriptors.md`), and in the
 * tests that pin the shape, in one change. The generated artifact already
 * stamps the framework release that wrote it, and the platform refuses an
 * artifact from another release, so a contract change rides on a release
 * change rather than needing its own version field in the emitted source.
 *
 * Background (NestJS behavior first). In NestJS, a dynamic module is a plain
 * object with the same properties as a static module plus one extra property,
 * `module` (docs.nestjs.com/fundamentals/dynamic-modules). The method names
 * are conventions, not keywords: `register()` for per-import configuration,
 * `forRoot()` for app-wide configuration, `forFeature()` for feature
 * resources, each with an `Async` counterpart that resolves options through
 * dependency injection. AponiaJS mirrors all of this through
 * `ConfigurableModuleBuilder` and `ModuleAsyncOptions` in
 * `@aponiajs/common`, whose three async arms are `useFactory`, `useClass`,
 * and `useExisting` [verified].
 *
 * What this contract records. A registration is a static method call on a
 * module class — `CacheModule.forRoot({...})`,
 * `CacheModule.forRootAsync({ useFactory, inject })`,
 * `DatabaseModule.register({...})` — written either inline in an `@Module()`
 * `imports` array or as an exported `const` that array names. The analysis
 * (`packages/cli/src/generation/module-descriptors.ts`) reads the call
 * without running it, and the emitter
 * (`packages/cli/src/generation/descriptor-emitter.ts`) replays it verbatim
 * in the generated module's `imports` array. The options are descriptor
 * data: a literal is copied as source text, and an async registration is
 * recorded both as that text and as the structured plan below, so a
 * build-time reader never has to re-parse the call.
 *
 * Serialization rules.
 *
 * 1. Options are copied verbatim as source text, never evaluated and never
 *    re-serialized from a value. The generated module therefore builds the
 *    same options value the application wrote, through the same call.
 * 2. Every name the copied text reads must resolve through the declaring
 *    file's own imports or exports — the one rule in
 *    `generation/source-imports.ts`. A name it cannot resolve declines the
 *    importing module with `DYNAMIC_OPTIONS_UNREADABLE`; it is never guessed.
 * 3. The generated source replays the call:
 *    `<ModuleClass>.<method>(<options>)`, placed in the importing module's
 *    `imports` array. The runtime lowers the returned `DynamicModule` exactly
 *    as it lowers one the decorators produced.
 * 4. `import.meta` in recorded options declines the module
 *    (`DYNAMIC_OPTIONS_UNREADABLE`): it resolves against the generated file's
 *    location, not the file that wrote it, so copying it would change its
 *    meaning whenever the two files sit in different directories.
 * 5. Async `imports` inside the recorded options are replayed as the module
 *    class references the application wrote, not as descriptor constants.
 *    Lowering them to descriptors is later work for the codegen track; the
 *    structured plan below is what that track reads instead.
 * 6. Every record this contract describes is frozen, in declaration order,
 *    and every decline carries a code from `DynamicModuleDeclineCode` — never
 *    a bare reason, and never silence.
 *
 * How the invoker / DI plan reads a recorded registration. The generated
 * source form is what the runtime consumes: replaying the call returns a
 * `DynamicModule` whose providers the platform lowers normally. The analysis
 * form below is what a build-time DI planner consumes, without re-parsing:
 *
 * - sync (`kind: "sync"`, `sync.form: "literal"`): the options provider is
 *   the literal value, as if `provideValue(MODULE_OPTIONS_TOKEN, <options>)`
 *   had been written; `sync.options` is that literal's exact text.
 * - sync (`sync.form: "empty"`): the registration takes no options; the
 *   generated call has no argument.
 * - sync (`sync.form: "function"`, `forFeature` only): `sync.options` is the
 *   factory function's exact text, called with the configuration it reads.
 * - async (`kind: "async"`, `async.arm: "useFactory"`): the options provider
 *   is a factory over `async.inject` (each an `AnalyzedToken`, in order)
 *   calling `async.factory`; a factory that returns a Promise is awaited
 *   before the options are validated, exactly as `moduleOptionsProviders`
 *   does in `@aponiajs/common`.
 * - async (`async.arm: "useClass"`): the container constructs
 *   `async.factoryClass` and asks it through its factory method (`create`
 *   by default) for the options; the class is itself a provider.
 * - async (`async.arm: "useExisting"`): the container asks the existing
 *   provider `async.existing` through the same factory method, and registers
 *   no second instance.
 */

/** The static method names that build a dynamic module registration. */
export type DynamicRegistrationMethod =
  | "forRoot"
  | "forRootAsync"
  | "register"
  | "registerAsync"
  | "forFeature"
  | "forFeatureAsync";

/** Whether a registration resolves its options literally or through the container. */
export type DynamicRegistrationKind = "sync" | "async";

/** The arm of `ModuleAsyncOptions` an async registration takes. */
export type DynamicAsyncArm = "useFactory" | "useClass" | "useExisting";

/**
 * Why a dynamic module registration could not be recorded, as a closed code.
 *
 * A decline is never silent: the emitter reports the module with its code and
 * reason, and the module keeps booting from its decorators. The codes are
 * closed so a consumer can match on them instead of parsing reason text.
 */
export type DynamicModuleDeclineCode =
  /** The call declares more than one argument (for example `PluginModule.forRoot(plugin, key)` or `ServeStaticModule.forRoot(a, b)`). */
  | "DYNAMIC_OPTIONS_ARITY"
  /** The synchronous options argument is not an object literal (and, for `forFeature`, not a factory function either). */
  | "DYNAMIC_OPTIONS_NOT_LITERAL"
  /** A name the recorded options read cannot be imported into the generated module, or the options read `import.meta`. */
  | "DYNAMIC_OPTIONS_UNREADABLE"
  /** The async options argument is missing or is not an object literal. */
  | "DYNAMIC_ASYNC_OPTIONS_NOT_LITERAL"
  /** The async options state none of `useFactory`, `useClass`, or `useExisting`. */
  | "DYNAMIC_ASYNC_ARM_MISSING"
  /** The async options state more than one of `useFactory`, `useClass`, or `useExisting`. */
  | "DYNAMIC_ASYNC_ARM_AMBIGUOUS"
  /** `useFactory` is not an arrow or function expression, an identifier, or a property access. */
  | "DYNAMIC_FACTORY_NOT_COPYABLE"
  /** `useClass` is not an identifier or a property access naming a class. */
  | "DYNAMIC_FACTORY_CLASS_NOT_IMPORTABLE"
  /** `useExisting` is not an identifier or a property access naming a provider. */
  | "DYNAMIC_EXISTING_NOT_IMPORTABLE"
  /** `inject` is not an array literal of readable tokens. */
  | "DYNAMIC_INJECT_TOKEN_NOT_IMPORTABLE"
  /** An `imports` entry of the async options is not an identifier or a registration call. */
  | "DYNAMIC_ASYNC_IMPORT_NOT_RECORDABLE"
  /** An `imports` entry names a recorded registration the importing file does not import, so the generated module cannot replay it. */
  | "DYNAMIC_REGISTRATION_NOT_IMPORTABLE"
  /** Two recorded registrations share one name, or a registration shares its name with a module class, so the generated module cannot tell them apart. */
  | "DYNAMIC_REGISTRATION_AMBIGUOUS";

/**
 * The options a synchronous registration carries.
 *
 * `form: "empty"` is a call with no argument (`EventsModule.forRoot()`), whose
 * options default inside the module. `form: "literal"` is one object literal
 * argument, copied verbatim. `form: "function"` is `forFeature`'s factory
 * function, copied verbatim; no other method takes one.
 */
export interface AnalyzedDynamicSyncOptions {
  /** Which shape the synchronous argument takes. */
  readonly form: "empty" | "literal" | "function";
  /** The argument's exact text, or `undefined` when `form` is `"empty"`. */
  readonly options: string | undefined;
}

/**
 * The options an asynchronous registration carries, in structured form.
 *
 * `options` is the whole object literal's exact text, which is what the
 * emitter replays; the other fields are the same object parsed, so a
 * build-time reader can plan dependency injection without re-parsing it.
 * Exactly one of `factory`, `factoryClass`, and `existing` is set, matching
 * `arm`. `inject` records the tokens the options object's `inject` property
 * names, in order; only the `useFactory` arm is expected to declare one, and
 * only that arm's `inject` is consumed by the DI plan.
 * `imports` names the modules the async options resolve against, as the
 * expression texts the application wrote, in declaration order.
 */
export interface AnalyzedDynamicAsyncOptions {
  /** Which arm of `ModuleAsyncOptions` the registration takes. */
  readonly arm: DynamicAsyncArm;
  /** The `useFactory` expression's exact text, or `undefined` for the other arms. */
  readonly factory: string | undefined;
  /** The `useClass` class's exact text, or `undefined` for the other arms. */
  readonly factoryClass: string | undefined;
  /** The `useExisting` provider's exact text, or `undefined` for the other arms. */
  readonly existing: string | undefined;
  /** The tokens the options object's `inject` property names, in order; empty when the options declare no `inject` property. Only the `useFactory` arm is expected to declare one. */
  readonly inject: readonly AnalyzedToken[];
  /** The `imports` entries' exact texts, in declaration order. */
  readonly imports: readonly string[];
  /** The whole async options object's exact text, as the emitter replays it. */
  readonly options: string;
}

/**
 * One dynamic module registration, read statically from its call.
 *
 * `source` is the call's exact text — `CacheModule.forRoot({ ttlMs: 60000 })`
 * — which is what the emitter writes into the generated module. When the
 * registration is recordable, `declineCode` and `declineReason` are
 * `undefined` and the `sync` or `async` plan (matching `kind`) is set. When it
 * is not, the plan is `undefined` and the decline fields name the code and
 * the reason, so the emitter can report the module instead of guessing.
 */
export interface AnalyzedDynamicModuleRegistration {
  /** The module class the call hangs off, exactly as written (for example `CacheModule`). */
  readonly moduleClass: string;
  /** The static method the call invokes. */
  readonly method: DynamicRegistrationMethod;
  /** Whether the registration resolves its options literally or through the container. */
  readonly kind: DynamicRegistrationKind;
  /** The call's exact text, ready to be emitted into generated source. */
  readonly source: string;
  /** The synchronous plan, set exactly when `kind` is `"sync"` and the registration is recordable. */
  readonly sync: AnalyzedDynamicSyncOptions | undefined;
  /** The asynchronous plan, set exactly when `kind` is `"async"` and the registration is recordable. */
  readonly async: AnalyzedDynamicAsyncOptions | undefined;
  /** The decline code, or `undefined` when the registration is recordable. */
  readonly declineCode: DynamicModuleDeclineCode | undefined;
  /** Why the registration could not be recorded, or `undefined` when it is recordable. */
  readonly declineReason: string | undefined;
}

/**
 * A registration a file binds to a `const`, so an `@Module()` in another file
 * can import it by name.
 *
 * Only a `const` qualifies: a `let` or a `var` can be reassigned after the
 * registration ran, so its initializer is not necessarily the value the
 * application imports. The binding is recorded whether or not its file
 * exports it: the emitter replays the registration's call rather than
 * importing the `const`, so an unexported binding is still replayable, and
 * an `imports` entry that names a binding its file does not import declines
 * with `DYNAMIC_REGISTRATION_NOT_IMPORTABLE`.
 */
export interface AnalyzedDynamicModuleBinding {
  /** The `const` name the importing module writes, exactly as declared. */
  readonly name: string;
  /** The registration the `const` is initialized with. */
  readonly registration: AnalyzedDynamicModuleRegistration;
}
