import { isAbsolute, resolve } from "node:path";
import { Node } from "ts-morph";
import { toImportPath } from "./project-configuration.ts";
import {
  parseSourceExpression,
  readExpressionImports,
  readExpressionValueNames,
  substituteExpression,
} from "./source-imports.ts";
import type { SourceSubstitution } from "./source-imports.ts";
import type { AnalyzedDynamicModuleRegistration } from "../interfaces/dynamic-module-descriptor.interface.ts";
import type {
  AnalyzedController,
  AnalyzedEnhancers,
  AnalyzedRoute,
  AnalyzedRouteSchemaSlot,
} from "../interfaces/controller-routes.interface.ts";
import type {
  AnalyzedConstructorDependency,
  AnalyzedGateway,
  AnalyzedGatewayHandler,
  AnalyzedInjectedDependency,
  AnalyzedModule,
  AnalyzedModuleEntry,
  AnalyzedTypedDependency,
} from "../interfaces/module-descriptors.interface.ts";
import type {
  SourceImport,
  SourceImportForm,
  SourceImportKind,
  SourceImports,
} from "../interfaces/source-imports.interface.ts";
import type {
  DeclinedDescriptor,
  DeclinedRouteDescriptor,
  DescriptorSourceFile,
  EmittedModuleDescriptors,
  ModuleDescriptorProvenance,
} from "../interfaces/descriptor-emitter.interface.ts";

/**
 * The file a build writes, relative to the configured source root. It is a
 * fixed name so an application's entrypoint can import it without configuration.
 */
export const descriptorModuleFileName = "descriptors.generated.ts";

const aponiaModuleSpecifier = "@aponiajs/common";
const platformModuleSpecifier = "@aponiajs/platform-elysia";
const defineModuleName = "defineModule";
const defineControllerRoutesName = "defineControllerRoutes";
const defineGatewayName = "defineWebSocketGateway";
const provideClassName = "provideClass";

/**
 * Every helper a generated module calls, by name.
 *
 * The four are the constants above, and the type exists so the helper-to-module
 * lookup below is total: a generated file imports exactly the helpers its body
 * calls, and a name outside this union would have no module to import from.
 */
type DescriptorHelper =
  | typeof defineControllerRoutesName
  | typeof defineGatewayName
  | typeof defineModuleName
  | typeof provideClassName;

/**
 * The module each helper is imported from.
 *
 * `defineModule` and the provider helpers are `@aponiajs/common` contracts, but
 * `defineControllerRoutes` and `defineWebSocketGateway` are the
 * platform's own descriptor authoring surface, because compiling a declared
 * controller into native routes and a declared gateway into a native WebSocket
 * route is the platform's job. A generated file therefore imports from both
 * packages, which an application booting through `AponiaFactory.create` already
 * depends on.
 */
const helperSpecifiers: Readonly<Record<DescriptorHelper, string>> = {
  [defineModuleName]: aponiaModuleSpecifier,
  [defineControllerRoutesName]: platformModuleSpecifier,
  [defineGatewayName]: platformModuleSpecifier,
  [provideClassName]: aponiaModuleSpecifier,
};

/**
 * The suffix on the module descriptor constant a generated module declares.
 *
 * A module's `imports` entry names a module class, and a generated module cannot
 * name that class back — the class it was lowered from is exactly what the
 * application stops booting through. The descriptor constant is what it names
 * instead, and the suffix is what keeps the constant from colliding with a
 * declaration of the same name.
 */
const descriptorSuffix = "Descriptor";

/**
 * The name the generated module exports its record of descriptors under. It is
 * reserved for the same reason the helper names are.
 */
const moduleDescriptorArtifactName = "moduleDescriptorArtifact";

/**
 * A module class the emitter read, and the names its own file can read.
 *
 * The file's resolvable names travel with the declaration because every
 * expression the emitter copies — a provider call, a schema slot — has to be
 * imported from where that file imported it.
 */
interface ModuleDeclaration {
  readonly name: string;
  readonly file: string;
  readonly imports: SourceImports;
  readonly module: AnalyzedModule;
}

/** A `@Controller()` class, with the routes and the dependencies normally read from metadata. */
interface ControllerDeclaration {
  readonly name: string;
  readonly file: string;
  readonly imports: SourceImports;
  readonly path: string;
  readonly dependencies: readonly AnalyzedConstructorDependency[];
  /** Why the analysis could not read the class whole, or empty when it did. */
  readonly unreadable: readonly string[];
  readonly routes: readonly AnalyzedRoute[];
}

/**
 * An `@Injectable()` or `@WebSocketGateway()` class, whose provider token is the
 * class itself.
 *
 * `gateway` is set when the class is a gateway, whatever else also decorates it:
 * bootstrap discovers every class provider as a potential gateway, so a class
 * that is both `@Injectable()` and `@WebSocketGateway()` is one provider that is
 * also one gateway, and it is emitted as the declared gateway it is rather than
 * as the bare class whose decorators would have to be read again.
 */
interface ProviderDeclaration {
  readonly name: string;
  readonly file: string;
  readonly imports: SourceImports;
  readonly dependencies: readonly AnalyzedConstructorDependency[];
  /** Why the analysis could not read the class whole, or empty when it did. */
  readonly unreadable: readonly string[];
  readonly gateway: AnalyzedGateway | undefined;
}

/**
 * A `@Validation()` model class, with the validator the emitter substitutes for
 * it in a schema slot and the names its own file can read.
 */
interface ValidationModelDeclaration {
  readonly name: string;
  readonly file: string;
  readonly imports: SourceImports;
  /** The validator to emit, or `undefined` when the analysis could not read one. */
  readonly validator: string | undefined;
  /** Why the model's validator could not be read, or empty when it could. */
  readonly unreadable: readonly string[];
}

/**
 * A dynamic module registration a file binds to a `const`, with the names
 * that file can read.
 *
 * The registration's option names resolve against this file, not against the
 * module that imports the `const`: the options were written here, so this is
 * where their imports live.
 */
interface DynamicBindingDeclaration {
  readonly name: string;
  readonly file: string;
  readonly imports: SourceImports;
  readonly registration: AnalyzedDynamicModuleRegistration;
}

/**
 * One recorded plugin import, as the catalog resolves it.
 *
 * The generated module imports the binding by name from the file that binds
 * it, so the catalog needs the name and the file — and whether the file
 * exports it, because a binding the file keeps private cannot be imported.
 */
interface PluginBindingDeclaration {
  readonly name: string;
  readonly file: string;
  readonly exported: boolean;
}

/**
 * Every declaration this build read, keyed by class name.
 *
 * A name two declarations share is left out of the lookup maps and recorded in
 * `duplicates` instead: a generated module addresses a class by name, so two
 * classes with one name cannot both be addressed, and picking one would be a
 * guess.
 */
interface ProjectCatalog {
  readonly modules: readonly ModuleDeclaration[];
  readonly controllerByName: ReadonlyMap<string, ControllerDeclaration>;
  readonly providerByName: ReadonlyMap<string, ProviderDeclaration>;
  readonly validationByName: ReadonlyMap<string, ValidationModelDeclaration>;
  /** Recorded registrations, keyed by the `const` name an importing module writes. */
  readonly dynamicByName: ReadonlyMap<string, DynamicBindingDeclaration>;
  /** Registration names two bindings share, or a registration shares with a module class. */
  readonly ambiguousDynamics: ReadonlySet<string>;
  /** Recorded plugin imports, keyed by the `const` name an importing module writes. */
  readonly pluginByName: ReadonlyMap<string, PluginBindingDeclaration>;
  /** Plugin import names two bindings share, or a plugin import shares with a module class or a registration. */
  readonly ambiguousPlugins: ReadonlySet<string>;
  readonly duplicates: ReadonlySet<string>;
}

/** One name a generated module has to import, resolved from where it will live. */
interface ModuleImport {
  readonly name: string;
  readonly exportedName: string;
  readonly specifier: string;
  readonly form: SourceImportForm;
  readonly kind: SourceImportKind;
}

/** A module the emitter could declare, in the pieces it renders from. */
interface ModulePlan {
  readonly declaration: ModuleDeclaration;
  /** The names the module's body reads, in first-use order. */
  readonly references: readonly ModuleImport[];
  /** The names of the modules this one imports, which have to be declared before it. */
  readonly dependencies: readonly string[];
  /** The helpers the body calls, so an unused one is never imported. */
  readonly helpers: ReadonlySet<DescriptorHelper>;
  /** The lines of the `defineModule({ ... })` body, without the call itself. */
  readonly body: readonly string[];
}

/** A rendered declaration, or why it could not be rendered. */
type Emission =
  | { readonly kind: "source"; readonly source: string }
  | { readonly kind: "declined"; readonly reason: string };

/** A copied expression and the names a generated module has to import for it. */
type ExpressionEmission =
  | {
      readonly kind: "source";
      readonly source: string;
      readonly references: readonly ModuleImport[];
    }
  | { readonly kind: "declined"; readonly reason: string };

/** A rendered provider, and the helpers rendering it calls. */
type ProviderEmission =
  | {
      readonly kind: "source";
      readonly source: string;
      readonly helpers: readonly DescriptorHelper[];
    }
  | { readonly kind: "declined"; readonly reason: string };

type PlannedModule =
  | { readonly kind: "plan"; readonly plan: ModulePlan }
  | { readonly kind: "declined"; readonly reason: string };

type ReferenceReading =
  | { readonly kind: "reference"; readonly reference: SourceImport }
  | { readonly kind: "declined"; readonly reason: string };

/** The enhancer fields one route states, or the reason it cannot state them. */
type EnhancerFields =
  | { readonly kind: "fields"; readonly fields: readonly string[] }
  | { readonly kind: "declined"; readonly reason: string };

/**
 * Emits a module that declares an application's module graph as data.
 *
 * The runtime lowers decorated classes into descriptors by reading
 * `reflect-metadata`, and that lowering is most of what an application does
 * before it can serve a request. This emitter writes the same descriptors as
 * literal source instead, so an application can boot without anyone reading
 * decorator metadata: `defineModule` and `defineControllerRoutes` are the
 * platform's own descriptor authoring surface, and the generated module is
 * nothing more than a caller of them.
 *
 * The emitter covers what it can prove and declines the rest, exactly as the
 * invoker emitter does. A module whose declaration cannot be fully read, a
 * module that imports a module this build did not lower, and a module declaring
 * a route the emitter cannot state are all left out and reported: a controller
 * is declared whole, so emitting it without one of its routes would replace the
 * handler's answer with the platform's 404. A module left out of the generated
 * file keeps booting from its decorators, which is why a partial generated
 * module is a supported state rather than a broken one.
 *
 * A dynamic module registration is the exception to "imports name a lowered
 * module": a recordable `forRoot()` / `forRootAsync()` / `register()` /
 * `registerAsync()` / `forFeature()` / `forFeatureAsync()` call — inline in
 * the `imports` array or through an exported `const` the array names — is
 * replayed verbatim in the generated module's `imports`, with its options
 * recorded as descriptor data. See the frozen contract in
 * `../interfaces/dynamic-module-descriptor.interface.ts` for the exact shapes
 * and the decline codes an unrecordable registration reports.
 *
 * Nothing here runs the application. Every decision comes from the source the
 * analysis already read, so a class that only exists after a side effect is
 * invisible, and a provider factory is never called.
 *
 * @param files - One entry per source file the build read.
 * @param generatedFile - The path the module will be written to, which decides
 *   the specifier a copied import is rewritten to.
 * @param provenance - The release and Elysia the module was built against. The
 *   platform refuses an artifact from another release, so this travels with the
 *   descriptors rather than being left to the application to keep in step.
 */
export function emitModuleDescriptors(
  files: readonly DescriptorSourceFile[],
  generatedFile: string,
  provenance: ModuleDescriptorProvenance,
): EmittedModuleDescriptors {
  const catalog = readCatalog(files);
  const declined: DeclinedDescriptor[] = [];
  const plans = new Map<string, ModulePlan>();

  for (const declaration of catalog.modules) {
    if (declaration.name.length === 0) {
      declined.push(
        moduleDecline("", "the module class is anonymous, so a generated module cannot key it"),
      );
      continue;
    }
    if (catalog.duplicates.has(declaration.name)) {
      declined.push(
        moduleDecline(
          declaration.name,
          `two classes in the project are named "${declaration.name}", and a generated module addresses each module by that name`,
        ),
      );
      continue;
    }

    const planned = planModule(declaration, catalog, generatedFile, declined);
    if (planned.kind === "declined") {
      declined.push(moduleDecline(declaration.name, planned.reason));
      continue;
    }

    plans.set(declaration.name, planned.plan);
  }

  const ordered = orderEmittableModules(plans, declined);
  if (ordered.length === 0) {
    return Object.freeze({ source: undefined, declined: Object.freeze(declined) });
  }

  return Object.freeze({
    source: renderModuleFile(ordered, provenance),
    declined: Object.freeze(declined),
  });
}

/**
 * Renders the artifact a build writes when it can no longer declare the graph.
 *
 * A build that lowers nothing — because a source change made the root module
 * undeclarable and no other module could be lowered — must still replace the
 * artifact it wrote before. Leaving the previous file on disk would hand the
 * platform an artifact that matches its stamp, is well-formed, and holds a
 * declaration for the root the application named, so bootstrap would adopt a
 * graph missing a declaration the source now writes. The empty record is that
 * replacement: it carries no module declaration, so `selectRootModuleDescriptor`
 * refuses it whole and lowers the decorated root instead — the same boot an
 * application that never had an artifact gets. The shape is unchanged
 * (`{ framework, elysia, modules }`), so an entrypoint that imports the value
 * still type-checks.
 *
 * @param provenance - The release and Elysia to stamp, exactly as a lowerable
 *   build stamps its artifact, so a refusal still names both sides.
 */
export function emitEmptyModuleDescriptorArtifact(provenance: ModuleDescriptorProvenance): string {
  return renderModuleFile([], provenance);
}

/**
 * Reads every file's declarations into one catalog.
 *
 * Both analyses the emitter consumes run per file and know nothing of the
 * others, while a generated module is one flat file, so this is where the two
 * collide: a class name that appears twice anywhere is recorded as ambiguous
 * rather than resolved by file order.
 */
function readCatalog(files: readonly DescriptorSourceFile[]): ProjectCatalog {
  const modules: ModuleDeclaration[] = [];
  const moduleNames = new Set<string>();
  const controllerByName = new Map<string, ControllerDeclaration>();
  const providerByName = new Map<string, ProviderDeclaration>();
  const validationByName = new Map<string, ValidationModelDeclaration>();
  const bindingDeclarations: DynamicBindingDeclaration[] = [];
  const pluginDeclarations: PluginBindingDeclaration[] = [];
  const duplicates = new Set<string>();

  const add = <T>(map: Map<string, T>, name: string, declaration: T): void => {
    if (name.length === 0) {
      return;
    }
    if (map.has(name)) {
      map.delete(name);
      duplicates.add(name);
      return;
    }
    if (!duplicates.has(name)) {
      map.set(name, declaration);
    }
  };

  for (const file of files) {
    for (const module of file.descriptors.modules) {
      // A module name is not a lookup the emitter resolves; it is the constant
      // declared for it and the key it is recorded under, so two classes sharing
      // one name would be declared twice in one file.
      if (moduleNames.has(module.className)) {
        duplicates.add(module.className);
      }
      moduleNames.add(module.className);
      modules.push({ name: module.className, file: file.file, imports: file.imports, module });
    }

    for (const declaration of file.descriptors.controllers) {
      const controller: AnalyzedController | undefined = file.controllers.find(
        (entry) => entry.className === declaration.className,
      );
      if (controller === undefined) {
        continue;
      }
      add(controllerByName, declaration.className, {
        name: declaration.className,
        file: file.file,
        imports: file.imports,
        path: controller.path,
        dependencies: declaration.dependencies,
        unreadable: declaration.unreadable,
        routes: controller.routes,
      });
    }

    // A class can be both `@Injectable()` and `@WebSocketGateway()`, and it is
    // one provider either way, so the gateway reading is the one recorded and the
    // remaining injectables are added after it. Recording it twice would make it
    // look like two classes sharing a name, which is the one thing this map
    // refuses to guess about.
    const injectables = new Map(
      file.descriptors.injectables.map((declaration) => [declaration.className, declaration]),
    );
    for (const gateway of file.descriptors.gateways) {
      const injectable = injectables.get(gateway.className);
      injectables.delete(gateway.className);
      add(providerByName, gateway.className, {
        name: gateway.className,
        file: file.file,
        imports: file.imports,
        dependencies: gateway.dependencies,
        unreadable: Object.freeze([
          ...new Set([...(injectable?.unreadable ?? []), ...gateway.unreadable]),
        ]),
        gateway,
      });
    }
    for (const declaration of injectables.values()) {
      add(providerByName, declaration.className, {
        name: declaration.className,
        file: file.file,
        imports: file.imports,
        dependencies: declaration.dependencies,
        unreadable: declaration.unreadable,
        gateway: undefined,
      });
    }

    for (const model of file.descriptors.validationModels) {
      add(validationByName, model.className, {
        name: model.className,
        file: file.file,
        imports: file.imports,
        validator: model.validator,
        unreadable: model.unreadable,
      });
    }

    for (const binding of file.descriptors.dynamicModules) {
      bindingDeclarations.push({
        name: binding.name,
        file: file.file,
        imports: file.imports,
        registration: binding.registration,
      });
    }

    for (const binding of file.descriptors.pluginImports) {
      pluginDeclarations.push({
        name: binding.name,
        file: file.file,
        exported: binding.exported,
      });
    }
  }

  // A registration name is resolved only after every file has been read,
  // because a module class in a later file may claim the same name: two
  // bindings sharing one name, or a binding sharing it with a module class,
  // cannot both be imported into one generated file, so neither is resolved
  // and the name is recorded as ambiguous instead.
  const dynamicByName = new Map<string, DynamicBindingDeclaration>();
  const ambiguousDynamics = new Set<string>();
  for (const binding of bindingDeclarations) {
    if (
      binding.name.length === 0 ||
      dynamicByName.has(binding.name) ||
      moduleNames.has(binding.name) ||
      duplicates.has(binding.name)
    ) {
      dynamicByName.delete(binding.name);
      ambiguousDynamics.add(binding.name);
      continue;
    }
    dynamicByName.set(binding.name, binding);
  }

  // A plugin import name is resolved the same way, against the same
  // collisions — plus a registration of the same name, which the generated
  // module would otherwise have to import and replay at once.
  const pluginByName = new Map<string, PluginBindingDeclaration>();
  const ambiguousPlugins = new Set<string>();
  for (const binding of pluginDeclarations) {
    if (
      binding.name.length === 0 ||
      pluginByName.has(binding.name) ||
      moduleNames.has(binding.name) ||
      dynamicByName.has(binding.name) ||
      duplicates.has(binding.name)
    ) {
      pluginByName.delete(binding.name);
      ambiguousPlugins.add(binding.name);
      continue;
    }
    pluginByName.set(binding.name, binding);
  }

  return {
    modules: Object.freeze(modules),
    controllerByName,
    providerByName,
    validationByName,
    dynamicByName,
    ambiguousDynamics,
    pluginByName,
    ambiguousPlugins,
    duplicates,
  };
}

/** Reads one `@Module()` class into the pieces a generated module is rendered from. */
function planModule(
  declaration: ModuleDeclaration,
  catalog: ProjectCatalog,
  generatedFile: string,
  declined: DeclinedDescriptor[],
): PlannedModule {
  const reason = readCollectionReason(declaration.module);
  if (reason !== undefined) {
    return declinedResult(reason);
  }

  const references: ModuleImport[] = [];
  const dependencies: string[] = [];
  const helpers = new Set<DescriptorHelper>([defineModuleName]);

  const importedModules: string[] = [];
  for (const entry of declaration.module.imports) {
    // A registration call written inline replays here, with the options the
    // analysis recorded: the generated module imports the module class and
    // the names the options read, and the runtime lowers the returned
    // `DynamicModule` exactly as it lowers one the decorators produced.
    // A declined registration never reaches this loop — its reason is already
    // in the module's `collectionUnreadable` — but the renderer checks again,
    // because a binding's decline lives on the binding, not on this entry.
    if (entry.registration !== undefined) {
      const rendered = renderDynamicRegistration(
        entry.registration,
        declaration,
        generatedFile,
        references,
      );
      if (rendered.kind === "declined") {
        return rendered;
      }
      importedModules.push(rendered.source);
      continue;
    }

    // A name that resolves to a recorded registration replays that
    // registration instead of naming a descriptor constant: the
    // registration's options were written in the file that binds the
    // `const`, so their names resolve against that file, not this module's.
    const named = readNamedRegistration(entry, declaration, catalog);
    if (named.kind === "declined") {
      return declinedResult(named.reason);
    }
    if (named.kind === "binding") {
      const rendered = renderDynamicRegistration(
        named.binding.registration,
        named.binding,
        generatedFile,
        references,
      );
      if (rendered.kind === "declined") {
        return rendered;
      }
      importedModules.push(rendered.source);
      continue;
    }

    // A name that resolves to a recorded plugin import is imported by name
    // instead: the value is a frozen module import already, so the generated
    // module names it rather than replaying the `definePlugin` call — a
    // replay would build a second plugin under the same key.
    const plugin = readNamedPluginImport(entry, declaration, catalog);
    if (plugin.kind === "declined") {
      return declinedResult(plugin.reason);
    }
    if (plugin.kind === "binding") {
      references.push(resolveReference(plugin.reference, generatedFile));
      importedModules.push(entry.expression);
      continue;
    }

    const reading = readEntryReference(entry, declaration, "imports");
    if (reading.kind === "declined") {
      return reading;
    }

    // The same resolution for an alias: the entry names the local alias, so
    // the binding is found by the exported name, and the alias must point at
    // the file that binds the registration — otherwise the name means a
    // different value in this file and the normal lookup below applies.
    const bindingName = reading.reference.exportedName;
    if (catalog.ambiguousDynamics.has(bindingName)) {
      return declinedResult(
        `[DYNAMIC_REGISTRATION_AMBIGUOUS] The "imports" entry "${bindingName}" in ${declaration.file} names a registration whose name more than one declaration claims, so a generated module cannot tell them apart.`,
      );
    }
    const binding = catalog.dynamicByName.get(bindingName);
    if (binding !== undefined && resolve(reading.reference.specifier) === resolve(binding.file)) {
      const rendered = renderDynamicRegistration(
        binding.registration,
        binding,
        generatedFile,
        references,
      );
      if (rendered.kind === "declined") {
        return rendered;
      }
      importedModules.push(rendered.source);
      continue;
    }

    // The same resolution for a plugin import under an alias: the entry names
    // the local alias, so the binding is found by the exported name, and the
    // alias must point at the file that binds it.
    if (catalog.ambiguousPlugins.has(bindingName)) {
      return declinedResult(
        `[PLUGIN_IMPORT_AMBIGUOUS] The "imports" entry "${bindingName}" in ${declaration.file} names a plugin import whose name more than one declaration claims, so a generated module cannot tell them apart.`,
      );
    }
    const pluginBinding = catalog.pluginByName.get(bindingName);
    if (
      pluginBinding !== undefined &&
      resolve(reading.reference.specifier) === resolve(pluginBinding.file)
    ) {
      references.push(resolveReference(reading.reference, generatedFile));
      importedModules.push(reading.reference.name);
      continue;
    }

    const imported = catalog.modules.find(
      (module) => module.name === reading.reference.exportedName,
    );
    if (imported === undefined) {
      return declinedResult(
        unknownDeclarationReason(catalog, declaration, "imports", reading.reference.exportedName),
      );
    }

    importedModules.push(`${imported.name}${descriptorSuffix}`);
    dependencies.push(imported.name);
  }

  const controllerBlocks: string[] = [];
  for (const entry of declaration.module.controllers) {
    const reading = readEntryReference(entry, declaration, "controllers");
    if (reading.kind === "declined") {
      return reading;
    }

    const controller = catalog.controllerByName.get(reading.reference.exportedName);
    if (controller === undefined) {
      return declinedResult(
        unknownDeclarationReason(
          catalog,
          declaration,
          "controllers",
          reading.reference.exportedName,
        ),
      );
    }

    references.push(resolveReference(reading.reference, generatedFile));
    helpers.add(defineControllerRoutesName);

    const rendered = renderController(
      controller,
      reading.reference.name,
      catalog,
      generatedFile,
      references,
      declined,
      declaration.name,
    );
    if (rendered.kind === "declined") {
      return rendered;
    }
    controllerBlocks.push(rendered.source);
  }

  const providerBlocks: string[] = [];
  for (const entry of declaration.module.providers) {
    const rendered = renderProvider(entry, declaration, catalog, generatedFile, references);
    if (rendered.kind === "declined") {
      return rendered;
    }
    providerBlocks.push(rendered.source);
    for (const helper of rendered.helpers) {
      helpers.add(helper);
    }
  }

  const exportedNames: string[] = [];
  for (const entry of declaration.module.exports) {
    const reading = readEntryReference(entry, declaration, "exports");
    if (reading.kind === "declined") {
      return reading;
    }
    references.push(resolveReference(reading.reference, generatedFile));
    exportedNames.push(reading.reference.name);
  }

  const body: string[] = [`id: ${JSON.stringify(declaration.name)},`];
  if (declaration.module.global) {
    body.push("global: true,");
  }
  if (importedModules.length > 0) {
    body.push(...renderCollection("imports", importedModules));
  }
  if (controllerBlocks.length > 0) {
    body.push(...renderCollection("controllers", controllerBlocks));
  }
  if (providerBlocks.length > 0) {
    body.push(...renderCollection("providers", providerBlocks));
  }
  if (exportedNames.length > 0) {
    body.push(...renderCollection("exports", exportedNames));
  }

  return {
    kind: "plan",
    plan: {
      declaration,
      references: Object.freeze(references),
      dependencies: Object.freeze(dependencies),
      helpers,
      body: Object.freeze(body),
    },
  };
}

/**
 * Why a module's own collections cannot be lowered, or `undefined` when they can.
 *
 * Only the collections are checked. `AnalyzedModule.unreadable` also repeats the
 * reasons the module class's own constructor dependencies carry, and the
 * container never resolves a module class — treating those reasons as
 * disqualifying would decline a module that boots perfectly well. So the check
 * reads `collectionUnreadable`, which the analysis fills with the collections'
 * own reasons and the reason each unreadable element carries.
 */
function readCollectionReason(module: AnalyzedModule): string | undefined {
  return module.collectionUnreadable[0];
}

/**
 * Reads one collection entry as the name a generated module can import.
 *
 * `@Module()` accepts whole expressions for a provider, and the emitter copies
 * those verbatim, but every collection keyed by a class or a token — imports,
 * controllers, exports — has to be a bare identifier. Anything else is a value
 * the build would have to re-derive, which is exactly the kind of computation
 * that cannot be read statically.
 */
function readEntryReference(
  entry: AnalyzedModuleEntry,
  declaration: { readonly file: string; readonly imports: SourceImports },
  collection: string,
): ReferenceReading {
  const description = `The "${collection}" entry "${entry.expression}" in ${declaration.file}`;
  const node = parseSourceExpression(entry.expression);
  if (!Node.isIdentifier(node) || node.getText() !== entry.expression) {
    return declinedResult(
      `${description} must name its declaration with a single identifier to be lowered into a generated module.`,
    );
  }

  const reference = declaration.imports.get(entry.expression);
  if (reference === undefined) {
    return declinedResult(
      `${description} names "${entry.expression}", which is not an import or an export of the file it was written in.`,
    );
  }
  if (reference.kind === "type") {
    return declinedResult(
      `${description} reads "${entry.expression}" as a value, but the file imports it as a type.`,
    );
  }

  return { kind: "reference", reference };
}

/**
 * Renders one declared controller through `defineControllerRoutes`.
 *
 * The declared path is the decorator's own path, and the routes carry the facts
 * decorators read out of emitted metadata — the parameter bindings, whether a
 * handler with no decorated parameter takes the context, whether the route is
 * Promise-capable — so a declared controller reaches the platform's route
 * compiler with everything a decorated one had.
 *
 * `name` is the name the owning module's file knows the controller by, which is
 * what the generated module imports it as.
 */
function renderController(
  controller: ControllerDeclaration,
  name: string,
  catalog: ProjectCatalog,
  generatedFile: string,
  references: ModuleImport[],
  declined: DeclinedDescriptor[],
  moduleName: string,
): Emission {
  const inject = renderDependencyTokens(
    controller,
    generatedFile,
    references,
    `The controller ${controller.name} in ${controller.file}`,
  );
  if (inject.kind === "declined") {
    return inject;
  }

  const routes: string[] = [];
  for (const route of controller.routes) {
    const rendered = renderRoute(
      route,
      controller,
      catalog,
      generatedFile,
      references,
      declined,
      moduleName,
    );
    if (rendered.kind === "declined") {
      return rendered;
    }
    routes.push(rendered.source);
  }

  return {
    kind: "source",
    source: [
      `${defineControllerRoutesName}(${name}, {`,
      `  path: ${JSON.stringify(controller.path)},`,
      `  inject: ${inject.source},`,
      ...renderCollection("routes", routes, 1),
      "})",
    ].join("\n"),
  };
}

/**
 * Renders one route plan, or declines it.
 *
 * A route that cannot be stated sinks the module declaring it, and it is
 * reported as a route because that is the declaration the application has to
 * change before the next build can generate the module.
 */
function renderRoute(
  route: AnalyzedRoute,
  controller: ControllerDeclaration,
  catalog: ProjectCatalog,
  generatedFile: string,
  references: ModuleImport[],
  declined: DeclinedDescriptor[],
  moduleName: string,
): Emission {
  if (route.unreadable !== undefined) {
    return declineRoute(declined, moduleName, controller, route, route.unreadable);
  }

  const schemaReason = route.schema?.unreadable;
  if (schemaReason !== undefined) {
    return declineRoute(declined, moduleName, controller, route, schemaReason);
  }

  // An enhancer the analysis could not read is as disqualifying as a schema slot
  // it could not read: emitting the route without the guard, interceptor, or
  // filter the application declared would leave it less protected than the
  // decorated one, which is the failure this artifact must never cause. The
  // module keeps booting from its own decorators instead.
  const enhancerReason = route.enhancers.unreadable;
  if (enhancerReason !== undefined) {
    return declineRoute(declined, moduleName, controller, route, enhancerReason);
  }

  // The property key is what the platform looks the handler up by, and the only
  // key a generated module can name is a plain one. A computed name reaches the
  // analysis as its own source text, which is not the key the runtime recorded.
  const propertyKey = readPropertyKey(route);
  if (propertyKey === undefined) {
    return declineRoute(
      declined,
      moduleName,
      controller,
      route,
      "the handler's name is not a plain property key, so a generated module cannot look it up",
    );
  }

  const fields: string[] = [
    `method: ${JSON.stringify(route.method)},`,
    `path: ${JSON.stringify(route.path)},`,
    `propertyKey: ${JSON.stringify(propertyKey)},`,
  ];

  if (route.parameters.length > 0) {
    fields.push(
      ...renderCollection(
        "parameters",
        route.parameters.map(
          (parameter) =>
            // `property` is required by the platform's parameter metadata even
            // when the decorator named no property, so it is written as
            // `undefined` rather than left out. Omitting it would make the
            // generated module fail the application's own type check, and the
            // runtime reads the same `undefined` either way.
            `{ index: ${parameter.index}, kind: ${JSON.stringify(parameter.kind)}, property: ` +
            `${parameter.property === undefined ? "undefined" : JSON.stringify(parameter.property)} }`,
        ),
      ),
    );
  } else if (route.declaresParameters || route.usesArgumentsObject) {
    // Omitting this would send the platform's whole-context fallback back to
    // reading the handler's own source, which is the inference a declared route
    // exists to remove.
    fields.push("takesContext: true,");
  }

  if (route.declaresSynchronousReturn) {
    fields.push("promiseCapable: false,");
  }

  if (route.schema !== undefined) {
    const slots: string[] = [];
    for (const slot of route.schema.slots) {
      const rendered = renderSchemaSlot(
        slot,
        controller,
        catalog,
        generatedFile,
        `${description(controller, route)}'s "${slot.slot}" schema`,
      );
      if (rendered.kind === "declined") {
        return declineRoute(declined, moduleName, controller, route, rendered.reason);
      }
      references.push(...rendered.references);
      slots.push(`${slot.slot}: ${rendered.source}`);
    }
    fields.push(`schema: { ${slots.join(", ")} },`);
  }

  const enhancers = renderEnhancers(
    route.enhancers,
    controller,
    generatedFile,
    references,
    description(controller, route),
  );
  if (enhancers.kind === "declined") {
    return declineRoute(declined, moduleName, controller, route, enhancers.reason);
  }
  fields.push(...enhancers.fields);

  return { kind: "source", source: ["{", ...indentLines(fields, 1), "}"].join("\n") };
}

/**
 * Renders the enhancer classes a route declares, as the names a generated
 * module has to import for them.
 *
 * The list a decorated controller compiles to is the class's own declarations
 * joined with the handler's, which is what the analysis already reported, so
 * each name is resolved the way a provider token is: the declaring file's own
 * import, or a declaration it exports itself. A name the file cannot read is
 * declined rather than guessed at, because dropping one would leave the route
 * running fewer enhancers than the application declared.
 *
 * A field is written only when its list is non-empty, which keeps an
 * enhancer-free route — the starter's every route — byte-identical to what the
 * emitter wrote before it knew about enhancers.
 */
function renderEnhancers(
  enhancers: AnalyzedEnhancers,
  controller: ControllerDeclaration,
  generatedFile: string,
  references: ModuleImport[],
  description: string,
): EnhancerFields {
  const fields: string[] = [];

  for (const [field, names] of [
    ["guards", enhancers.guards],
    ["interceptors", enhancers.interceptors],
    ["filters", enhancers.filters],
  ] as const) {
    if (names.length === 0) {
      continue;
    }

    const rendered: string[] = [];
    for (const name of names) {
      const reference = controller.imports.get(name);
      if (reference === undefined || reference.kind === "type") {
        return declinedResult(
          `${description} declares the ${field} "${name}", which is not an import or an export of the file it was written in.`,
        );
      }

      references.push(resolveReference(reference, generatedFile));
      rendered.push(reference.name);
    }
    fields.push(`${field}: [${rendered.join(", ")}],`);
  }

  return { kind: "fields", fields: Object.freeze(fields) };
}

/**
 * Renders one schema slot, resolving a `@Validation()` model to its validator.
 *
 * A decorated route names the model class and the platform resolves it while the
 * route mounts, by reading `Symbol.for("aponia.validation.metadata")` off the
 * class. A generated route states the validator itself instead, which is what
 * takes that read off the startup path.
 *
 * The validator is read from the model's own file, so the names it has to import
 * are that file's. It has to be, because a model's validator normally reads a
 * module-private constant of that file — the starter's
 * `t.Partial(createUserSchema)` is exactly that — and the analysis has already
 * folded those constants into the expression it reported. A model whose validator
 * the analysis could not read is declined with its own reason rather than emitted
 * as the class: emitting the class would leave the runtime doing the metadata read
 * this emitter exists to remove, and the route would silently keep the very cost
 * it was supposed to lose.
 *
 * A name the catalog does not hold — a raw validator, a class from another package
 * — is copied verbatim, which is what the runtime does with it: a validator that is
 * not a callable model class is passed to Elysia unchanged.
 */
function renderSchemaSlot(
  slot: AnalyzedRouteSchemaSlot,
  controller: ControllerDeclaration,
  catalog: ProjectCatalog,
  generatedFile: string,
  description: string,
): ExpressionEmission {
  const node = parseSourceExpression(slot.expression);
  const resolved = new Set<string>();
  const substitutions: SourceSubstitution[] = [];
  const references: ModuleImport[] = [];

  for (const identifier of readExpressionValueNames(node)) {
    const name = identifier.getText();
    const model = catalog.validationByName.get(name);
    if (model === undefined || !readsModel(controller, name, model)) {
      continue;
    }

    const validator = model.validator;
    if (validator === undefined) {
      return declinedResult(
        model.unreadable[0] ??
          `The validator of the model ${model.name} in ${model.file} could not be read.`,
      );
    }

    const rendered = emitExpression(
      validator,
      model,
      generatedFile,
      `The validator of the model ${model.name} in ${model.file}`,
    );
    if (rendered.kind === "declined") {
      return rendered;
    }

    resolved.add(name);
    references.push(...rendered.references);
    substitutions.push({ identifier, text: validator });
  }

  if (substitutions.length === 0) {
    return emitExpression(slot.expression, controller, generatedFile, description);
  }

  const reading = readExpressionImports(node, controller.imports, description);
  if (reading.unreadable !== undefined) {
    return declinedResult(reading.unreadable);
  }

  references.push(
    ...reading.references
      .filter((reference) => !resolved.has(reference.name))
      .map((reference) => resolveReference(reference, generatedFile)),
  );

  return {
    kind: "source",
    source: substituteExpression(node, substitutions),
    references: Object.freeze(references),
  };
}

/**
 * Whether the model the catalog holds under `name` is the one the controller
 * wrote.
 *
 * A name that appears in two declarations is already recorded as ambiguous and
 * never reaches the catalog, so this is about a name that means one thing
 * project-wide but is imported from somewhere else by this file: the slot would
 * then be naming a class the build never read, and substituting another model's
 * validator into it would be a guess about a route. A specifier written without
 * its extension names the same file as the one it would resolve to.
 */
function readsModel(
  controller: ControllerDeclaration,
  name: string,
  model: ValidationModelDeclaration,
): boolean {
  const reference = controller.imports.get(name);
  if (reference === undefined) {
    return false;
  }

  const target = resolve(model.file);
  return resolve(reference.specifier) === target || resolve(`${reference.specifier}.ts`) === target;
}

/**
 * The names a recorded registration may read without importing them.
 *
 * A registration's options are copied verbatim into the generated module, and
 * the copy has to name everything the original read — except the runtime's own
 * globals, which no file imports: `Bun` (the Bun namespace this repository
 * runs on), `process`, and the ECMAScript and WinterCG globals (`URL`, `JSON`,
 * `fetch`, and the rest). The reference application's auth registration reads
 * `Bun.env.JWT_SECRET`; without this set it would decline for reading a name
 * no import provides, even though the generated module reads the same global
 * the application does.
 *
 * The set is closed and deliberately small. A name on it is read as the
 * runtime's global — a file must not declare a module-private binding with
 * one of these names and expect a recorded registration to read it, because
 * the generated module cannot name that binding. A name the file itself
 * imports or exports is never treated as ambient: the file's own binding wins,
 * and the generated module imports it. Anything else still declines with
 * `DYNAMIC_OPTIONS_UNREADABLE`.
 *
 * This allowance applies to dynamic registrations only. Provider calls and
 * schema slots copied by `emitExpression` keep the strict rule — a name they
 * read must resolve through the owning file — so this change cannot newly
 * accept a provider or a route the build declined before.
 */
const ambientGlobalNames: ReadonlySet<string> = new Set([
  "Array",
  "ArrayBuffer",
  "BigInt",
  "Boolean",
  "Buffer",
  "Bun",
  "Date",
  "Error",
  "Headers",
  "Intl",
  "JSON",
  "Map",
  "Math",
  "Number",
  "Object",
  "Promise",
  "Proxy",
  "RangeError",
  "Reflect",
  "RegExp",
  "Request",
  "Response",
  "Set",
  "String",
  "Symbol",
  "TextDecoder",
  "TextEncoder",
  "TypeError",
  "URL",
  "URLSearchParams",
  "WeakMap",
  "WeakSet",
  "clearInterval",
  "clearTimeout",
  "console",
  "crypto",
  "fetch",
  "globalThis",
  "performance",
  "process",
  "queueMicrotask",
  "setInterval",
  "setTimeout",
  "structuredClone",
]);

/**
 * Renders one recorded dynamic module registration as the call the generated
 * module replays.
 *
 * The call is copied verbatim — module class, method, and options exactly as
 * the application wrote them — so the generated module builds the same
 * `DynamicModule` the decorators built, with the same providers, exports, and
 * identity. The names the call reads resolve against the file that wrote it,
 * which is the binding's file for a `const` registration and the module's own
 * file for an inline one; a name neither file can name declines the module
 * with `DYNAMIC_OPTIONS_UNREADABLE` rather than being guessed at.
 *
 * A declined registration is reported with its own code, which the analysis
 * already prefixed to its reason. The async options' own `imports` are
 * replayed as the class references the application wrote, not as descriptor
 * constants: lowering them is later work for the codegen track, and the
 * structured plan the analysis recorded is what that track reads instead.
 */
function renderDynamicRegistration(
  registration: AnalyzedDynamicModuleRegistration,
  owner: { readonly file: string; readonly imports: SourceImports },
  generatedFile: string,
  references: ModuleImport[],
): Emission {
  if (registration.declineCode !== undefined) {
    return declinedResult(
      registration.declineReason ??
        `[${registration.declineCode}] The dynamic module registration "${registration.source}" in ${owner.file} could not be recorded.`,
    );
  }

  const description = `The dynamic module registration "${registration.source}" in ${owner.file}`;
  const reading = readRegistrationReferences(
    registration.source,
    owner,
    generatedFile,
    description,
  );
  if (reading.kind === "declined") {
    return reading;
  }

  references.push(...reading.references);
  return { kind: "source", source: registration.source };
}

/**
 * Reads the names one recorded registration needs the generated module to
 * import, or why it cannot be copied.
 *
 * This mirrors `emitExpression`'s rule — every value name the expression reads
 * must resolve through the owning file — with the one difference the contract
 * states: a name in `ambientGlobalNames` that the file itself does not bind
 * needs no import, because the generated module reads the same runtime global
 * the application did. It is a separate reader rather than a flag on
 * `emitExpression` so the allowance cannot leak into provider calls and schema
 * slots, which keep the strict rule.
 */
function readRegistrationReferences(
  source: string,
  owner: { readonly file: string; readonly imports: SourceImports },
  generatedFile: string,
  description: string,
): ExpressionEmission {
  const node = parseSourceExpression(source);
  const references: ModuleImport[] = [];
  const seen = new Set<string>();

  for (const identifier of readExpressionValueNames(node)) {
    const name = identifier.getText();
    if (seen.has(name)) {
      continue;
    }
    seen.add(name);

    const sourceImport = owner.imports.get(name);
    if (sourceImport === undefined) {
      if (ambientGlobalNames.has(name)) {
        continue;
      }
      return declinedResult(
        `[DYNAMIC_OPTIONS_UNREADABLE] ${description} reads "${name}", which is not an import or an export of the file it was written in, so a generated module cannot name it.`,
      );
    }
    if (sourceImport.kind === "type") {
      return declinedResult(
        `[DYNAMIC_OPTIONS_UNREADABLE] ${description} reads "${name}" as a value, but the file imports it as a type.`,
      );
    }
    references.push(resolveReference(sourceImport, generatedFile));
  }

  return {
    kind: "source",
    source,
    references: Object.freeze(references),
  };
}

/**
 * Renders one provider entry.
 *
 * A bare class the build read is the case worth rewriting, and the runtime
 * lowers it by reflecting on the class — so the emitter writes the same
 * `provideClass` call with the dependencies the analysis read instead, which is
 * the reflection this artifact exists to remove. A class the build read as a
 * gateway is the other case: bootstrap discovers gateways by reflecting on
 * `useClass`, so the emitter writes `defineWebSocketGateway` with the same
 * plan that reflection would have produced.
 *
 * Everything else is copied verbatim, which is exactly what the runtime does with
 * it: `compileProvider` passes a provider value through unchanged, so a
 * `provideValue(...)` call, a factory result, or a class outside the project is
 * the same value in generated source once its names are imported. Copying is not
 * a guess — the runtime applies its own rule to the same expression either way —
 * and a name the copied expression reads that its file does not export is
 * reported instead.
 */
function renderProvider(
  entry: AnalyzedModuleEntry,
  declaration: ModuleDeclaration,
  catalog: ProjectCatalog,
  generatedFile: string,
  references: ModuleImport[],
): ProviderEmission {
  const description = `The "providers" entry "${entry.expression}" in ${declaration.file}`;
  const node = parseSourceExpression(entry.expression);
  const provider =
    Node.isIdentifier(node) && node.getText() === entry.expression
      ? catalog.providerByName.get(entry.expression)
      : undefined;

  if (provider === undefined) {
    const rendered = emitExpression(entry.expression, declaration, generatedFile, description);
    if (rendered.kind === "declined") {
      return rendered;
    }

    references.push(...rendered.references);
    return { kind: "source", source: rendered.source, helpers: [] };
  }

  const reference = provider.imports.get(provider.name);
  if (reference === undefined || reference.kind === "type") {
    return declinedResult(
      `${description} names "${provider.name}", which its own file does not export as a value.`,
    );
  }

  references.push(resolveReference(reference, generatedFile));
  const inject = renderDependencyTokens(
    provider,
    generatedFile,
    references,
    `The provider ${provider.name} in ${provider.file}`,
  );
  if (inject.kind === "declined") {
    return inject;
  }

  if (provider.gateway !== undefined) {
    return renderGatewayProvider(
      provider.gateway,
      reference.name,
      inject.source,
      description,
      provider,
      generatedFile,
      references,
    );
  }

  return {
    kind: "source",
    source: `${provideClassName}(${reference.name}, ${inject.source})`,
    helpers: [provideClassName],
  };
}

/**
 * Renders one declared gateway's plan.
 *
 * The path, the handlers, and the server properties are what bootstrap reads off
 * `useClass` for a decorated gateway, stated as data instead: the plan carries
 * the same events, the same property keys, the same parameter bindings, and the
 * same server properties, so a gateway declared this way is mounted by the same
 * bootstrap step and rejected by the same checks.
 *
 * A plan the analysis could not read whole is declined rather than partially
 * emitted, for the same reason a route is: a gateway that dropped a handler would
 * answer for the application with a silent gap where a message used to be
 * handled, and the module declaring it keeps booting from its decorators instead.
 */
function renderGatewayProvider(
  gateway: AnalyzedGateway,
  name: string,
  inject: string,
  description: string,
  provider: ProviderDeclaration,
  generatedFile: string,
  references: ModuleImport[],
): ProviderEmission {
  const reason = gateway.unreadable[0];
  if (reason !== undefined) {
    return declinedResult(reason);
  }

  // The analysis reports an unreadable path as a reason, so a gateway that
  // reached this point declares one; the guard keeps the emitter from writing a
  // plan that would silently mount at the platform's default instead.
  const path = gateway.path;
  if (path === undefined) {
    return declinedResult(`${description} declares a path this analysis could not read.`);
  }

  const fields: string[] = [`path: ${JSON.stringify(path)},`, `inject: ${inject},`];
  if (gateway.maxPayloadLength !== undefined) {
    fields.push(`maxPayloadLength: ${gateway.maxPayloadLength},`);
  }
  if (gateway.guards.length > 0) {
    const rendered: string[] = [];
    for (const guard of gateway.guards) {
      const reference = provider.imports.get(guard);
      if (reference === undefined || reference.kind === "type") {
        return declinedResult(
          `${description} declares the guard "${guard}", which is not an import or an export of the file it was written in.`,
        );
      }
      references.push(resolveReference(reference, generatedFile));
      rendered.push(reference.name);
    }
    fields.push(`guards: [${rendered.join(", ")}],`);
  }
  if (gateway.origins.length > 0) {
    fields.push(
      `origins: [${gateway.origins.map((origin) => JSON.stringify(origin)).join(", ")}],`,
    );
  }
  if (gateway.idleTimeoutMs !== undefined) {
    fields.push(`idleTimeoutMs: ${gateway.idleTimeoutMs},`);
  }
  if (gateway.sendPings !== undefined) {
    fields.push(`sendPings: ${gateway.sendPings},`);
  }
  if (gateway.handlers.length > 0) {
    fields.push(...renderCollection("handlers", gateway.handlers.map(renderGatewayHandler)));
  }
  if (gateway.serverProperties.length > 0) {
    fields.push(
      `serverProperties: [${gateway.serverProperties.map((property) => JSON.stringify(property)).join(", ")}],`,
    );
  }

  return {
    kind: "source",
    source: [`${defineGatewayName}(${name}, {`, ...indentLines(fields, 1), "})"].join("\n"),
    helpers: [defineGatewayName],
  };
}

/**
 * One handler of a declared gateway.
 *
 * `property` is required by the platform's parameter metadata even when the
 * decorator named no property, so it is written as `undefined` rather than left
 * out — the same rule the route parameters follow, and the runtime reads the same
 * `undefined` either way.
 */
function renderGatewayHandler(handler: AnalyzedGatewayHandler): string {
  const fields: string[] = [
    `event: ${JSON.stringify(handler.event)},`,
    `propertyKey: ${JSON.stringify(handler.propertyKey)},`,
  ];
  if (handler.parameters.length > 0) {
    fields.push(
      ...renderCollection(
        "parameters",
        handler.parameters.map(
          (parameter) =>
            `{ index: ${parameter.index}, kind: ${JSON.stringify(parameter.kind)}, property: ` +
            `${parameter.property === undefined ? "undefined" : JSON.stringify(parameter.property)} }`,
        ),
      ),
    );
  }

  return ["{", ...indentLines(fields, 1), "}"].join("\n");
}

/**
 * Renders the token list a class's constructor dependencies resolve to.
 *
 * `@Inject()` names a token outright, and the declared type is what the runtime
 * falls back to through `design:paramtypes` — so both are stated, and both have
 * to name something the generated module can import as a value. A string or a
 * `Symbol.for(...)` token is written as the expression it is, because that
 * expression resolves to the same token in the generated module. A token built
 * at run time, such as `createToken(...)` inside a decorator, has no second copy
 * to make: calling the factory again would produce a token that is not the one
 * the application provides, so that class is declined rather than wired to
 * nothing.
 *
 * The declaration's own reasons are read first, because a class that declares no
 * constructor but extends one has no dependency entries at all: its dependencies
 * are the base class's, which the analysis does not read, and the runtime reads
 * the same inherited `design:paramtypes`. Wiring an empty list there would hand
 * the container a different constructor call than the decorators do.
 */
function renderDependencyTokens(
  owner: {
    readonly dependencies: readonly AnalyzedConstructorDependency[];
    readonly unreadable: readonly string[];
    readonly file: string;
    readonly imports: SourceImports;
  },
  generatedFile: string,
  references: ModuleImport[],
  description: string,
): Emission {
  const unreadable = owner.unreadable[0];
  if (unreadable !== undefined) {
    return declinedResult(unreadable);
  }

  const tokens: string[] = [];

  for (const dependency of owner.dependencies.filter(isResolvableDependency)) {
    if (dependency.source === "inject") {
      if (dependency.token.kind === "injection-token") {
        return declinedResult(
          `${description} injects ${dependency.token.expression}, whose identity a generated module cannot reproduce; bind the token to a named constant and inject that.`,
        );
      }

      if (dependency.token.kind === "string" || dependency.token.kind === "symbol") {
        tokens.push(dependency.token.expression);
        continue;
      }

      const injected = owner.imports.get(dependency.token.expression);
      if (injected === undefined || injected.kind === "type") {
        return declinedResult(
          `${description} injects "${dependency.token.expression}", which is not an import or an export of the file it was written in.`,
        );
      }

      references.push(resolveReference(injected, generatedFile));
      tokens.push(injected.name);
      continue;
    }

    const inherited = owner.imports.get(dependency.type);
    if (inherited === undefined || inherited.kind === "type") {
      return declinedResult(
        `${description} resolves the constructor parameter at index ${dependency.index} from the declared type "${dependency.type}", which a generated module cannot import as a value; annotate the parameter with @Inject() instead.`,
      );
    }

    references.push(resolveReference(inherited, generatedFile));
    tokens.push(inherited.name);
  }

  return { kind: "source", source: `[${tokens.join(", ")}]` };
}

/**
 * The dependencies the emitter can wire, for its type alone.
 *
 * Nothing is filtered out: the owning declaration's reasons are checked before
 * this runs, and the analysis repeats every unreadable dependency's reason
 * there, so a dependency that reached the loop is one the analysis resolved.
 */
function isResolvableDependency(
  dependency: AnalyzedConstructorDependency,
): dependency is AnalyzedInjectedDependency | AnalyzedTypedDependency {
  return dependency.source !== "unreadable";
}

/**
 * Reads one copied expression: what it reads, and why it cannot be copied.
 *
 * The names are read from the expression again rather than carried on the
 * analysis record, because one rule decides both — an expression the analysis
 * called readable is one whose every name resolves in the file it was written
 * in.
 */
function emitExpression(
  expression: string,
  declaration: { readonly file: string; readonly imports: SourceImports },
  generatedFile: string,
  description: string,
): ExpressionEmission {
  const reading = readExpressionImports(
    parseSourceExpression(expression),
    declaration.imports,
    description,
  );
  if (reading.unreadable !== undefined) {
    return declinedResult(reading.unreadable);
  }

  return {
    kind: "source",
    source: expression,
    references: Object.freeze(
      reading.references.map((reference) => resolveReference(reference, generatedFile)),
    ),
  };
}

/**
 * Orders the modules that can be emitted, and reports the ones that cannot.
 *
 * Three things decide whether a module can be written beside the others, and
 * each is a property of the file as a whole rather than of one module:
 *
 * - a module that imports a module this build did not lower has no descriptor to
 *   name, so it is dropped, and so is everything that imports it;
 * - two different declarations sharing one name cannot both be imported into one
 *   file, so every module needing that name is dropped;
 * - a module has to be declared before the modules importing it, because the
 *   descriptor constants are `const` bindings in one file. A cycle among them
 *   has no such order — and the application's own graph rejects it at boot — so
 *   its members are dropped too.
 *
 * The generated file also binds names of its own: the helpers it calls, the
 * constant it declares for each module, and the record it exports. An
 * application declaration wanting one of those names is dropped for the same
 * reason two declarations sharing a name are — one file cannot tell them apart.
 */
function orderEmittableModules(
  plans: ReadonlyMap<string, ModulePlan>,
  declined: DeclinedDescriptor[],
): readonly ModulePlan[] {
  const reserved = reservedNames(plans);
  const reachable = pruneUnemittable(plans, declined);
  const unambiguous = pruneAmbiguousNames(reachable, reserved, declined);

  const remaining = new Map(unambiguous);
  const ordered: ModulePlan[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining.values()].filter((plan) =>
      plan.dependencies.every((dependency) => !remaining.has(dependency)),
    );
    if (ready.length === 0) {
      for (const plan of remaining.values()) {
        declined.push(
          moduleDecline(
            plan.declaration.name,
            "it takes part in a module import cycle, which has no declaration order in one generated file",
          ),
        );
      }
      break;
    }

    for (const plan of ready) {
      ordered.push(plan);
      remaining.delete(plan.declaration.name);
    }
  }

  return Object.freeze(ordered);
}

/** Every name the generated file binds for itself. */
function reservedNames(plans: ReadonlyMap<string, ModulePlan>): ReadonlySet<string> {
  const names = new Set<string>([moduleDescriptorArtifactName]);
  for (const plan of plans.values()) {
    names.add(`${plan.declaration.name}${descriptorSuffix}`);
    for (const helper of plan.helpers) {
      names.add(helper);
    }
  }

  return names;
}

/** Drops every module that imports a module this build did not lower, transitively. */
function pruneUnemittable(
  plans: ReadonlyMap<string, ModulePlan>,
  declined: DeclinedDescriptor[],
): ReadonlyMap<string, ModulePlan> {
  const reachable = new Map(plans);
  while (true) {
    const dropped = [...reachable.values()].filter((plan) =>
      plan.dependencies.some((dependency) => !reachable.has(dependency)),
    );
    if (dropped.length === 0) {
      return reachable;
    }

    for (const plan of dropped) {
      const missing = plan.dependencies.find((dependency) => !reachable.has(dependency));
      declined.push(
        moduleDecline(
          plan.declaration.name,
          `it imports "${missing}", which this build did not lower into the generated module`,
        ),
      );
      reachable.delete(plan.declaration.name);
    }
  }
}

/** Drops every module needing a name two different declarations both claim. */
function pruneAmbiguousNames(
  plans: ReadonlyMap<string, ModulePlan>,
  reserved: ReadonlySet<string>,
  declined: DeclinedDescriptor[],
): ReadonlyMap<string, ModulePlan> {
  const byName = new Map<string, ModuleImport[]>();
  for (const plan of plans.values()) {
    for (const reference of plan.references) {
      const known = byName.get(reference.name);
      if (known === undefined) {
        byName.set(reference.name, [reference]);
      } else if (!known.some((entry) => sameImport(entry, reference))) {
        known.push(reference);
      }
    }
  }

  const ambiguous = new Set(
    [...byName]
      .filter(([name, entries]) => entries.length > 1 || reserved.has(name))
      .map(([name]) => name),
  );
  if (ambiguous.size === 0) {
    return plans;
  }

  const kept = new Map(plans);
  for (const plan of plans.values()) {
    const conflict = plan.references.find((reference) => ambiguous.has(reference.name));
    if (conflict === undefined) {
      continue;
    }
    declined.push(
      moduleDecline(
        plan.declaration.name,
        `it needs the name "${conflict.name}", which the generated file either binds for itself or binds to two different declarations`,
      ),
    );
    kept.delete(plan.declaration.name);
  }

  return kept;
}

/** Renders the whole generated file: its imports, its module constants, and the artifact holding them. */
function renderModuleFile(
  ordered: readonly ModulePlan[],
  provenance: ModuleDescriptorProvenance,
): string {
  const lines: string[] = [
    "// Generated by @aponiajs/cli. Do not edit.",
    ...renderImports(ordered),
  ];

  for (const plan of ordered) {
    lines.push(
      "",
      `const ${plan.declaration.name}${descriptorSuffix} = ${defineModuleName}({`,
      ...indentLines(plan.body, 1),
      "});",
    );
  }

  lines.push(
    "",
    "/**",
    " * What the platform consumes. An artifact from another AponiaJS release, and",
    " * one that holds no declaration for the root module the application names,",
    " * are refused whole: bootstrap lowers that module from its decorators instead,",
    " * which costs the lowering rather than a boot that cannot start. A file from",
    " * this release is adopted whole, so `aponia build` has to run again after the",
    " * module graph changes.",
    " *",
    " * `elysia` is the version this file was generated against, or `null` when",
    " * `aponia build` could not resolve an installed one. It is reported with the",
    " * refusal so a mismatch names both sides.",
    " */",
    `export const ${moduleDescriptorArtifactName} = Object.freeze({`,
    `  framework: ${JSON.stringify(provenance.framework)},`,
    `  elysia: ${JSON.stringify(provenance.elysia)},`,
    "  modules: Object.freeze({",
    ...ordered.map(
      (plan) => `    ${plan.declaration.name}: ${plan.declaration.name}${descriptorSuffix},`,
    ),
    "  }),",
    "});",
    "",
  );

  return lines.join("\n");
}

/**
 * Renders the import block.
 *
 * The helper names come from the descriptor authoring packages and are written
 * only when a body calls them, so a module declaring no controller does not
 * import the controller helper. Every other name is one the application wrote,
 * rewritten to a specifier that resolves from where the generated file lives;
 * modules referring to the same declaration share one import, and a name bound
 * two different ways never reaches this point.
 */
function renderImports(ordered: readonly ModulePlan[]): readonly string[] {
  const helpers = [...new Set(ordered.flatMap((plan) => [...plan.helpers]))].toSorted();
  const references: ModuleImport[] = [];
  for (const plan of ordered) {
    for (const reference of plan.references) {
      if (!references.some((known) => sameImport(known, reference))) {
        references.push(reference);
      }
    }
  }

  const lines: string[] = [];
  for (const specifier of [aponiaModuleSpecifier, platformModuleSpecifier]) {
    const names = helpers.filter((helper) => helperSpecifiers[helper] === specifier);
    if (names.length > 0) {
      lines.push(`import { ${names.join(", ")} } from ${JSON.stringify(specifier)};`);
    }
  }
  for (const reference of references) {
    lines.push(renderReferenceImport(reference));
  }

  return lines;
}

function renderReferenceImport(reference: ModuleImport): string {
  const specifier = JSON.stringify(reference.specifier);
  const typeOnly = reference.kind === "type" ? " type" : "";
  if (reference.form === "namespace") {
    return `import${typeOnly} * as ${reference.name} from ${specifier};`;
  }
  if (reference.form === "default") {
    return `import${typeOnly} ${reference.name} from ${specifier};`;
  }

  const imported =
    reference.name === reference.exportedName
      ? reference.name
      : `${reference.exportedName} as ${reference.name}`;
  return `import${typeOnly} { ${imported} } from ${specifier};`;
}

/**
 * Resolves one name for the file it will be written into.
 *
 * A relative specifier was already resolved against the file it was written in,
 * because that file's directory is the only place it means anything; from there
 * it is written relative to the generated file. A bare specifier is the
 * toolchain's to resolve and is kept as written.
 */
function resolveReference(reference: SourceImport, generatedFile: string): ModuleImport {
  return Object.freeze({
    name: reference.name,
    exportedName: reference.exportedName,
    specifier: isAbsolute(reference.specifier)
      ? toImportPath(generatedFile, reference.specifier)
      : reference.specifier,
    form: reference.form,
    kind: reference.kind,
  });
}

function sameImport(left: ModuleImport, right: ModuleImport): boolean {
  return (
    left.name === right.name &&
    left.exportedName === right.exportedName &&
    left.specifier === right.specifier &&
    left.form === right.form &&
    left.kind === right.kind
  );
}

/** Renders an array literal, indented one level per `level`, with every entry comma-terminated. */
function renderCollection(name: string, entries: readonly string[], level = 0): readonly string[] {
  return indentLines(
    [`${name}: [`, ...indentLines(entries.flatMap(commaTerminated), 1), "],"],
    level,
  );
}

function commaTerminated(entry: string): readonly string[] {
  const lines = entry.split("\n");
  return lines.map((line, index) => `${line}${index === lines.length - 1 ? "," : ""}`);
}

function indentLines(lines: readonly string[], level: number): readonly string[] {
  const prefix = "  ".repeat(level);
  return lines.map((line) => (line.length === 0 ? line : `${prefix}${line}`));
}

/**
 * The property key a generated plan can name.
 *
 * A method whose name is a computed key reaches the analysis as its own source
 * text — `[symbol]` — which is not the key the runtime recorded, and one whose
 * name is a string literal keeps its quotes. Neither can be written back as a
 * key, so the route is declined instead of bound to a key no handler has.
 */
function readPropertyKey(route: AnalyzedRoute): string | undefined {
  const key = parseSourceExpression(route.methodName);
  return Node.isIdentifier(key) && key.getText() === route.methodName
    ? route.methodName
    : undefined;
}

function declineRoute(
  declined: DeclinedDescriptor[],
  module: string,
  controller: ControllerDeclaration,
  route: AnalyzedRoute,
  reason: string,
): Emission {
  const descriptor: DeclinedRouteDescriptor = Object.freeze({
    kind: "route",
    module,
    controller: controller.name,
    method: route.methodName,
    reason,
  });
  declined.push(descriptor);
  return declinedResult(reason);
}

function description(controller: ControllerDeclaration, route: AnalyzedRoute): string {
  return `@${route.method} ${controller.name}.${route.methodName} in ${controller.file}`;
}

function moduleDecline(module: string, reason: string): DeclinedDescriptor {
  return Object.freeze({ kind: "module", module, reason });
}

function declinedResult(reason: string): { readonly kind: "declined"; readonly reason: string } {
  return { kind: "declined", reason };
}

/**
 * What an `imports` entry that names a recorded registration resolves to.
 *
 * The entry writes a `const` name, and the generated module replays the call
 * that `const` binds — it never imports the `const` itself. Resolution is
 * therefore by file identity, not by the name alone: the binding counts only
 * when the module's file is the file that binds it, or imports the name from
 * that file. A name the file neither declares nor imports declines with
 * `DYNAMIC_REGISTRATION_NOT_IMPORTABLE`; a name that means a different value
 * in this file (imported from elsewhere under the same name) is not a
 * registration here at all, and the normal lookup below answers for it.
 */
type NamedRegistration =
  | { readonly kind: "binding"; readonly binding: DynamicBindingDeclaration }
  | { readonly kind: "declined"; readonly reason: string }
  | { readonly kind: "none" };

function readNamedRegistration(
  entry: AnalyzedModuleEntry,
  declaration: ModuleDeclaration,
  catalog: ProjectCatalog,
): NamedRegistration {
  const node = parseSourceExpression(entry.expression);
  if (!Node.isIdentifier(node) || node.getText() !== entry.expression) {
    return { kind: "none" };
  }

  const name = entry.expression;
  if (catalog.ambiguousDynamics.has(name)) {
    return {
      kind: "declined",
      reason:
        `[DYNAMIC_REGISTRATION_AMBIGUOUS] The "imports" entry "${name}" in ${declaration.file} names a registration ` +
        `whose name more than one declaration claims, so a generated module cannot tell them apart.`,
    };
  }

  const binding = catalog.dynamicByName.get(name);
  if (binding === undefined) {
    return { kind: "none" };
  }
  if (binding.file === declaration.file) {
    return { kind: "binding", binding };
  }

  const reference = declaration.imports.get(name);
  if (reference === undefined) {
    return {
      kind: "declined",
      reason:
        `[DYNAMIC_REGISTRATION_NOT_IMPORTABLE] The "imports" entry "${name}" in ${declaration.file} names a recorded ` +
        `registration the file does not import, so a generated module cannot replay it.`,
    };
  }
  if (resolve(reference.specifier) === resolve(binding.file)) {
    return { kind: "binding", binding };
  }

  return { kind: "none" };
}

/**
 * What an `imports` entry that names a recorded plugin import resolves to.
 *
 * The entry writes a `const` name, and the generated module imports that
 * `const` rather than replaying the `definePlugin` call — the value is a
 * frozen module import already, and a replay would build a second plugin
 * under the same key. Resolution is by file identity, not by the name alone:
 * the binding counts only when the module's file is the file that binds it,
 * or imports the name from that file. A binding its file keeps private
 * cannot be imported, so it declines rather than emitting an import the
 * generated module cannot resolve.
 */
type NamedPluginImport =
  | {
      readonly kind: "binding";
      readonly binding: PluginBindingDeclaration;
      readonly reference: SourceImport;
    }
  | { readonly kind: "declined"; readonly reason: string }
  | { readonly kind: "none" };

function readNamedPluginImport(
  entry: AnalyzedModuleEntry,
  declaration: ModuleDeclaration,
  catalog: ProjectCatalog,
): NamedPluginImport {
  const node = parseSourceExpression(entry.expression);
  if (!Node.isIdentifier(node) || node.getText() !== entry.expression) {
    return { kind: "none" };
  }

  const name = entry.expression;
  if (catalog.ambiguousPlugins.has(name)) {
    return {
      kind: "declined",
      reason:
        `[PLUGIN_IMPORT_AMBIGUOUS] The "imports" entry "${name}" in ${declaration.file} names a plugin import ` +
        `whose name more than one declaration claims, so a generated module cannot tell them apart.`,
    };
  }

  const binding = catalog.pluginByName.get(name);
  if (binding === undefined) {
    return { kind: "none" };
  }
  if (binding.file === declaration.file) {
    if (!binding.exported) {
      return {
        kind: "declined",
        reason:
          `[PLUGIN_IMPORT_NOT_IMPORTABLE] The "imports" entry "${name}" in ${declaration.file} names a plugin import ` +
          `the file binds but does not export, so a generated module cannot import it.`,
      };
    }
    return {
      kind: "binding",
      binding,
      reference: Object.freeze({
        name,
        exportedName: name,
        specifier: declaration.file,
        form: "named",
        kind: "value",
      }),
    };
  }

  const reference = declaration.imports.get(name);
  if (reference === undefined) {
    return {
      kind: "declined",
      reason:
        `[PLUGIN_IMPORT_NOT_IMPORTABLE] The "imports" entry "${name}" in ${declaration.file} names a plugin import ` +
        `the file does not import, so a generated module cannot name it.`,
    };
  }
  if (resolve(reference.specifier) === resolve(binding.file)) {
    return { kind: "binding", binding, reference };
  }

  return { kind: "none" };
}

/** Why a collection names a declaration this build cannot emit. */
function unknownDeclarationReason(
  catalog: ProjectCatalog,
  declaration: ModuleDeclaration,
  collection: string,
  name: string,
): string {
  return `The "${collection}" entry "${name}" in ${declaration.file} cannot be lowered: ${unknownReason(catalog, name)}.`;
}

function unknownReason(catalog: ProjectCatalog, name: string): string {
  return catalog.duplicates.has(name)
    ? `two classes in the project are named "${name}", and a generated module addresses each by that name`
    : `no declaration named "${name}" was read from the project's own source`;
}
