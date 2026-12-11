/**
 * The build-time dependency-injection plan for one dynamic module
 * registration.
 *
 * A plan is the structured reading of a registration the descriptor contract
 * records (`packages/cli/src/interfaces/dynamic-module-descriptor.interface.ts`):
 * the same registration the emitter replays verbatim as
 * `<ModuleClass>.<method>(<options>)`, read as the providers it contributes
 * and the modules it resolves against, so a build-time reader never has to
 * re-parse the call.
 *
 * The plan mirrors `moduleOptionsProviders` in `@aponiajs/common`
 * (NestJS behavior first: in NestJS a dynamic module is a plain object with
 * the same properties as a static module plus `module`, and the async arms
 * are `useFactory`, `useClass`, and `useExisting` — see
 * https://docs.nestjs.com/fundamentals/dynamic-modules), which is the one
 * lowering every asynchronous registration uses at runtime [verified]:
 *
 * - sync literal: the options provider is the literal value, as if
 *   `provideValue(MODULE_OPTIONS_TOKEN, <options>)` had been written.
 * - sync empty: the registration takes no options; it contributes no
 *   options provider.
 * - sync function (`forFeature` only): the factory function's exact text,
 *   called with the configuration it reads.
 * - async `useFactory`: one factory provider over `inject`, calling the
 *   factory; a factory that returns a Promise is awaited before the options
 *   are validated, exactly as `moduleOptionsProviders` does.
 * - async `useClass`: the container constructs the factory class (which is
 *   itself a provider, with its constructor dependencies read from
 *   `design:paramtypes`) and asks it through its factory method (`create` by
 *   default) for the options.
 * - async `useExisting`: the container asks the existing provider through
 *   the same factory method, and registers no second instance.
 *
 * Security. A plan replays source text verbatim, including any secret literal
 * present in `forRoot` options: generated output replays source text, so
 * never put real secrets in `forRoot` options. A plan carries that text as
 * data, exactly as the descriptor does; it must never be written to a log,
 * a diagnostic, or any new surface. This builder logs nothing.
 */

/** The static method names that build a dynamic module registration. */
export type DynamicModuleRegistrationMethod =
  | "forRoot"
  | "forRootAsync"
  | "register"
  | "registerAsync"
  | "forFeature"
  | "forFeatureAsync";

/** Whether a registration resolves its options literally or through the container. */
export type DynamicModuleRegistrationKind = "sync" | "async";

/** The arm of `ModuleAsyncOptions` an async registration takes. */
export type DynamicModuleAsyncArm = "useFactory" | "useClass" | "useExisting";

/**
 * One provider the registration contributes, as the source text that lowers
 * it.
 *
 * `expression` is the exact text a generated module writes for the provider:
 * a `provideValue` / `provideFactory` / `provideClass` call over the
 * recorded texts. `provide` names the token the provider answers for: the
 * module options token for the options provider, the factory class for a
 * `useClass` class provider.
 */
export type DynamicModuleDiPlanProvider =
  | {
      /** The options provider holds the literal value. */
      readonly kind: "value";
      /** The module options token. */
      readonly provide: "MODULE_OPTIONS_TOKEN";
      /** `provideValue(MODULE_OPTIONS_TOKEN, <options>)`. */
      readonly expression: string;
    }
  | {
      /** The options provider calls a factory over `inject`. */
      readonly kind: "factory";
      /** The module options token. */
      readonly provide: "MODULE_OPTIONS_TOKEN";
      /** The factory's exact text, or a generated call for `useClass` / `useExisting`. */
      readonly factory: string;
      /** The token expressions the factory resolves, in order. */
      readonly inject: readonly string[];
    }
  | {
      /** The factory class is itself a provider the container constructs. */
      readonly kind: "class";
      /** The factory class's exact text. */
      readonly provide: string;
      /** `provideClass(<factoryClass>)`, with constructor dependencies read from `design:paramtypes`. */
      readonly expression: string;
    };

/**
 * One module an async registration resolves against, lowered from the
 * `imports` entry the application wrote.
 *
 * A bare identifier is the module class itself. A registration call is the
 * registration's own plan, built recursively: the import is lowered to
 * descriptors rather than replayed as a class reference. That is the
 * lowering the descriptor contract leaves to this track.
 */
export type DynamicModuleDiPlanImport =
  | {
      /** The import names a module class directly. */
      readonly kind: "module";
      /** The module class's exact text. */
      readonly moduleClass: string;
    }
  | {
      /** The import is itself a dynamic module registration. */
      readonly kind: "registration";
      /** The registration call's exact text. */
      readonly source: string;
      /** The imported registration's own plan. */
      readonly plan: DynamicModuleDiPlan;
    };

/**
 * The DI plan for one dynamic module registration.
 *
 * `source` is the registration call's exact text, ready to be emitted into
 * generated source; `providers` is that call read as providers, in the order
 * `moduleOptionsProviders` contributes them. Every record is frozen.
 */
export interface DynamicModuleDiPlan {
  /** The module class the call hangs off, exactly as written. */
  readonly moduleClass: string;
  /** The static method the call invokes. */
  readonly method: DynamicModuleRegistrationMethod;
  /** Whether the registration resolves its options literally or through the container. */
  readonly kind: DynamicModuleRegistrationKind;
  /** The call's exact text, ready to be emitted into generated source. */
  readonly source: string;
  /** The providers the registration contributes, in lowering order. */
  readonly providers: readonly DynamicModuleDiPlanProvider[];
  /** The modules the registration resolves against, lowered; empty for sync registrations. */
  readonly imports: readonly DynamicModuleDiPlanImport[];
}

/**
 * The registration a DI-plan builder reads, as plain data.
 *
 * This is the compiler-owned input shape: the CLI adapts its
 * `AnalyzedDynamicModuleRegistration` to it (inject tokens by their
 * `expression`, imports by their exact texts), so this package never imports
 * the CLI's analysis types and the two stay in step through that one
 * adapter, not through a shared import.
 */
export interface DynamicModuleRegistrationPlanInput {
  /** The module class the call hangs off, exactly as written. */
  readonly moduleClass: string;
  /** The static method the call invokes. */
  readonly method: DynamicModuleRegistrationMethod;
  /** Whether the registration resolves its options literally or through the container. */
  readonly kind: DynamicModuleRegistrationKind;
  /** The call's exact text. */
  readonly source: string;
  /** The synchronous plan, set exactly when `kind` is `"sync"`. */
  readonly sync:
    | {
        /** Which shape the synchronous argument takes. */
        readonly form: "empty" | "literal" | "function";
        /** The argument's exact text, or `undefined` when `form` is `"empty"`. */
        readonly options: string | undefined;
      }
    | undefined;
  /** The asynchronous plan, set exactly when `kind` is `"async"`. */
  readonly async:
    | {
        /** Which arm of `ModuleAsyncOptions` the registration takes. */
        readonly arm: DynamicModuleAsyncArm;
        /** The `useFactory` expression's exact text, or `undefined` for the other arms. */
        readonly factory: string | undefined;
        /** The `useClass` class's exact text, or `undefined` for the other arms. */
        readonly factoryClass: string | undefined;
        /** The `useExisting` provider's exact text, or `undefined` for the other arms. */
        readonly existing: string | undefined;
        /** The token expressions `inject` resolves for the factory, in order; empty unless the arm is `"useFactory"`. */
        readonly inject: readonly string[];
        /** The `imports` entries' exact texts, in declaration order. */
        readonly imports: readonly string[];
      }
    | undefined;
}

/** What building a DI plan found: the plan, or why none can be built. */
export type DynamicModuleDiPlanResult =
  | { readonly plan: DynamicModuleDiPlan; readonly reason: undefined }
  | { readonly plan: undefined; readonly reason: string };

/**
 * Resolves one async `imports` entry that is itself a registration call.
 *
 * The builder calls it with the entry's exact text; the resolver returns
 * the entry lowered to a registration import, or `undefined` when the entry
 * names no registration the caller can plan. A bare module-class entry never
 * reaches the resolver. The resolver is the caller's: it is the one that
 * knows which registrations the project recorded.
 */
export type DynamicModuleImportResolver = (entry: string) => DynamicModuleDiPlanImport | undefined;
