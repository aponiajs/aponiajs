import {
  Node,
  Project,
  SyntaxKind,
  type CallExpression,
  type ClassDeclaration,
  type Decorator,
  type Expression,
  type MethodDeclaration,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  type PropertyDeclaration,
  type SourceFile,
} from "ts-morph";
import { readExpressionValueNames, substituteExpression } from "./source-imports.ts";
import type { SourceSubstitution } from "./source-imports.ts";
import type {
  AnalyzedDynamicAsyncOptions,
  AnalyzedDynamicModuleBinding,
  AnalyzedDynamicModuleRegistration,
  AnalyzedDynamicSyncOptions,
  DynamicAsyncArm,
  DynamicModuleDeclineCode,
  DynamicRegistrationMethod,
} from "../interfaces/dynamic-module-descriptor.interface.ts";
import type {
  AnalyzedConstructorDependency,
  AnalyzedControllerDeclaration,
  AnalyzedGateway,
  AnalyzedGatewayHandler,
  AnalyzedGatewayParameter,
  AnalyzedInjectable,
  AnalyzedModule,
  AnalyzedModuleDescriptors,
  AnalyzedModuleEntry,
  AnalyzedPluginImportBinding,
  AnalyzedToken,
  AnalyzedValidationModel,
} from "../interfaces/module-descriptors.interface.ts";

const aponiaModuleSpecifier = "@aponiajs/common";
const platformElysiaSpecifier = "@aponiajs/platform-elysia";
const definePluginName = "definePlugin";
const controllerDecoratorName = "Controller";
const moduleDecoratorName = "Module";
const globalDecoratorName = "Global";
const injectableDecoratorName = "Injectable";
const injectDecoratorName = "Inject";
const gatewayDecoratorName = "WebSocketGateway";
const subscribeMessageDecoratorName = "SubscribeMessage";
const messageBodyDecoratorName = "MessageBody";
const connectedSocketDecoratorName = "ConnectedSocket";
const webSocketServerDecoratorName = "WebSocketServer";
const validationDecoratorName = "Validation";
const injectionTokenFactoryName = "createToken";

/**
 * The path `@WebSocketGateway()` falls back to when it declares none.
 *
 * Mirrors `normalizeGatewayPath` in `@aponiajs/common`
 * (`packages/common/src/websockets/websocket.gateway.ts`), including its
 * rejection of an empty path.
 */
const defaultGatewayPath = "/ws";

/**
 * The options `@Module()` reads, which are exactly `ModuleMetadata`'s
 * collections in `@aponiajs/common`
 * (`packages/common/src/interfaces/decorators.interface.ts`).
 */
const moduleCollectionNames = ["imports", "controllers", "providers", "exports"] as const;

type ModuleCollectionName = (typeof moduleCollectionNames)[number];

const noDescriptors: AnalyzedModuleDescriptors = Object.freeze({
  modules: Object.freeze([]),
  controllers: Object.freeze([]),
  injectables: Object.freeze([]),
  gateways: Object.freeze([]),
  validationModels: Object.freeze([]),
  dynamicModules: Object.freeze([]),
  pluginImports: Object.freeze([]),
});

/**
 * The static method names that build a dynamic module registration.
 *
 * In NestJS these are conventions, not keywords — `register()` for per-import
 * configuration, `forRoot()` for app-wide configuration, `forFeature()` for
 * feature resources, each with an `Async` counterpart
 * (docs.nestjs.com/fundamentals/dynamic-modules) — and AponiaJS mirrors them
 * through `ConfigurableModuleBuilder` [verified]. A call under any other name
 * is not a registration, whatever its shape.
 */
const dynamicRegistrationMethods = [
  "forRoot",
  "forRootAsync",
  "register",
  "registerAsync",
  "forFeature",
  "forFeatureAsync",
] as const;

const noDependencies: DependencyReading = Object.freeze({
  dependencies: Object.freeze([]),
  reasons: Object.freeze([]),
});

/**
 * What a source file imports from `@aponiajs/common`.
 *
 * A decorator is Aponia's only when the file binds the decorator's name to that
 * exact module specifier, either through a named import or through a namespace
 * import. Matching by name alone would treat a same-named decorator from another
 * package as Aponia's, and would accept a file that never imports the framework
 * at all. A file that imports nothing from `@aponiajs/common` therefore yields
 * no declarations.
 *
 * Mirrors `AponiaDecoratorBindings` and `collectAponiaDecoratorBindings` in
 * `controller-routes.ts`, which owns the same rule for route analysis. This
 * module repeats them because that file's copy is private to it; keep the two in
 * step by hand.
 */
interface AponiaDecoratorBindings {
  /** Local name to exported name, so an aliased import still resolves. */
  readonly imports: ReadonlyMap<string, string>;
  readonly namespaces: ReadonlySet<string>;
}

/** A recognized decorator invocation and the arguments it was called with. */
interface AponiaDecoratorUse {
  readonly name: string;
  readonly arguments: readonly Node[];
}

/** The collections one `@Module()` options object declares. */
interface ModuleCollectionsReading {
  readonly imports: readonly AnalyzedModuleEntry[];
  readonly controllers: readonly AnalyzedModuleEntry[];
  readonly providers: readonly AnalyzedModuleEntry[];
  readonly exports: readonly AnalyzedModuleEntry[];
  /** Every reason a collection could not be read. */
  readonly reasons: readonly string[];
}

/** The path one `@WebSocketGateway()` declares, or why it could not be read. */
interface GatewayPathReading {
  readonly value: string | undefined;
  readonly reason: string | undefined;
}

/** The constructor dependencies one class declares, and why any could not be read. */
interface DependencyReading {
  readonly dependencies: readonly AnalyzedConstructorDependency[];
  readonly reasons: readonly string[];
}

/**
 * Reads one source file into the module declarations a descriptor emitter will
 * lower.
 *
 * Analysis is static and exact: it parses `source` with `ts-morph` and never
 * evaluates it, so a module, controller, provider, or gateway that only exists
 * after a side effect is invisible to it. Decorators are matched against the
 * `@aponiajs/common` import of the same file, results follow declaration order,
 * and every returned object is frozen. Controllers are read for their
 * constructor dependencies alone; their routes belong to
 * `analyzeControllerRoutes`.
 *
 * Readable means the analysis can write the same thing again: an identifier, a
 * property access, a `createToken(...)` call, or an array literal of them. A
 * declaration that is legal Aponia but whose value only exists at run time — a
 * module's options built from a variable, a token that is neither a reference
 * nor a `createToken(...)` call — is reported in the declaration's `unreadable`
 * list rather than dropped, because an omission there is indistinguishable from
 * a declaration that genuinely has nothing in it. Its consumer declines those
 * declarations and leaves them on the runtime's own compile path.
 *
 * A `@Validation()` model is read the same way. The analysis reports the
 * validator the decorator declares rather than the class the runtime would
 * resolve through it, and it folds the model file's own module-scope constants
 * into that expression, because a generated module can neither name a binding
 * the file does not export nor import one it does not declare.
 *
 * A dynamic module registration is read the same way again: a
 * `forRoot()` / `forRootAsync()` / `register()` / `registerAsync()` /
 * `forFeature()` / `forFeatureAsync()` call in an `imports` array, or a
 * top-level `const` initialized with one, is recorded as a registration
 * rather than dropped. Literal options are recorded as the text the call
 * wrote; an async registration is recorded as that text plus the structured
 * plan its arm, factory, and inject tokens state. What cannot be recorded —
 * options built from a variable, an async registration with no arm — is
 * recorded with its decline code instead, so the emitter reports the module
 * rather than declining it silently.
 *
 * A native plugin import is read the same way once more: a top-level `const`
 * initialized with a `definePlugin(...)` call is recorded as a plugin import
 * rather than dropped, so an `@Module()` in another file can import the value
 * by name and the generated module can import it the same way. The call
 * itself is never replayed — the value is a frozen module import, and
 * replaying its construction would build a second plugin under the same key.
 *
 * A decorator whose arguments contradict its documented signature throws a plain
 * `Error`, as does a gateway path the runtime itself rejects as empty. A bare
 * `@Module` or `@Injectable` that is never called is ignored, because the
 * framework's decorator factories must be invoked to record anything.
 *
 * @param source - The full text of one source file.
 * @param filePath - The file's path, used only to describe failures.
 */
export function analyzeModuleDescriptors(
  source: string,
  filePath: string,
): AnalyzedModuleDescriptors {
  const project = new Project({ useInMemoryFileSystem: true });
  const sourceFile = project.createSourceFile(filePath, source);
  const bindings = collectAponiaDecoratorBindings(sourceFile);
  // A registration is recognized by its method name alone, not by a decorator
  // binding, so a file that only imports the feature packages — the reference
  // application's `infrastructure.ts` imports `@aponiajs/auth`,
  // `@aponiajs/database`, and `@aponiajs/queue`, never `@aponiajs/common` —
  // still yields its registrations even though it yields no declarations.
  const dynamicModules = readDynamicModuleBindings(sourceFile, bindings, filePath);
  const pluginImports = readPluginImportBindings(sourceFile);
  if (bindings.imports.size === 0 && bindings.namespaces.size === 0) {
    return dynamicModules.length === 0 && pluginImports.length === 0
      ? noDescriptors
      : Object.freeze({
          ...noDescriptors,
          dynamicModules: Object.freeze(dynamicModules),
          pluginImports: Object.freeze(pluginImports),
        });
  }

  const modules: AnalyzedModule[] = [];
  const controllers: AnalyzedControllerDeclaration[] = [];
  const injectables: AnalyzedInjectable[] = [];
  const gateways: AnalyzedGateway[] = [];
  const validationModels: AnalyzedValidationModel[] = [];
  const modelConstants = readModelConstants(sourceFile);

  for (const declaration of sourceFile.getClasses()) {
    const uses = readDecoratorUses(declaration, bindings);

    const moduleUse = uses.find((use) => use.name === moduleDecoratorName);
    if (moduleUse) {
      const isGlobal = uses.some((use) => use.name === globalDecoratorName);
      modules.push(analyzeModule(declaration, moduleUse, bindings, filePath, isGlobal));
    }

    const controllerUse = uses.find((use) => use.name === controllerDecoratorName);
    if (controllerUse) {
      controllers.push(analyzeControllerDeclaration(declaration, bindings, filePath));
    }

    const injectableUse = uses.find((use) => use.name === injectableDecoratorName);
    if (injectableUse) {
      injectables.push(analyzeInjectable(declaration, injectableUse, bindings, filePath));
    }

    const gatewayUse = uses.find((use) => use.name === gatewayDecoratorName);
    if (gatewayUse) {
      gateways.push(analyzeGateway(declaration, gatewayUse, bindings, filePath));
    }

    const validationUse = uses.find((use) => use.name === validationDecoratorName);
    if (validationUse) {
      validationModels.push(
        analyzeValidationModel(declaration, validationUse, modelConstants, filePath),
      );
    }
  }

  return Object.freeze({
    modules: Object.freeze(modules),
    controllers: Object.freeze(controllers),
    injectables: Object.freeze(injectables),
    gateways: Object.freeze(gateways),
    validationModels: Object.freeze(validationModels),
    dynamicModules: Object.freeze(dynamicModules),
    pluginImports: Object.freeze(pluginImports),
  });
}

/**
 * Reads one class into a controller declaration when Aponia's `@Controller`
 * decorates it.
 *
 * The path and the routes belong to the route analysis, which owns the decorator
 * shapes that declare them. All this reads is what the container needs to build
 * the class, so a file whose controller declares no constructor is reported as
 * having no dependencies rather than being left out.
 */
function analyzeControllerDeclaration(
  declaration: ClassDeclaration,
  bindings: AponiaDecoratorBindings,
  filePath: string,
): AnalyzedControllerDeclaration {
  const dependencies = readDependencies(declaration, bindings, filePath);

  return Object.freeze({
    className: readClassName(declaration),
    dependencies: dependencies.dependencies,
    unreadable: dependencies.reasons,
  });
}

/**
 * Reads the decorator names a file imports from `@aponiajs/common`. Named
 * imports are recorded under their local alias, so
 * `import { Module as Declare } from "@aponiajs/common"` recognizes `@Declare()`.
 *
 * Mirrors `collectAponiaDecoratorBindings` in `controller-routes.ts`.
 */
function collectAponiaDecoratorBindings(sourceFile: SourceFile): AponiaDecoratorBindings {
  const imports = new Map<string, string>();
  const namespaces = new Set<string>();

  for (const declaration of sourceFile.getImportDeclarations()) {
    if (declaration.getModuleSpecifierValue() !== aponiaModuleSpecifier) {
      continue;
    }

    for (const namedImport of declaration.getNamedImports()) {
      imports.set(
        namedImport.getAliasNode()?.getText() ?? namedImport.getName(),
        namedImport.getName(),
      );
    }

    const namespaceImport = declaration.getNamespaceImport();
    if (namespaceImport) {
      namespaces.add(namespaceImport.getText());
    }
  }

  return { imports, namespaces };
}

/**
 * Reads every recognized decorator a class carries.
 *
 * A decorator that is applied more than once resolves to the first recognized
 * use, which is the one the runtime records: decorators are applied bottom-up,
 * so the topmost call is the last to write its metadata.
 */
function readDecoratorUses(
  declaration: ClassDeclaration,
  bindings: AponiaDecoratorBindings,
): readonly AponiaDecoratorUse[] {
  const uses: AponiaDecoratorUse[] = [];
  for (const decorator of declaration.getDecorators()) {
    const use = readDecoratorUse(decorator, bindings);
    if (use !== undefined) {
      uses.push(use);
    }
  }

  return uses;
}

/**
 * Reads one class into a module descriptor when Aponia's `@Module` decorates it.
 *
 * `@Module` takes exactly one options object. Every collection it declares is
 * read as written, and a collection it cannot read leaves the module reported
 * rather than empty.
 */
function analyzeModule(
  declaration: ClassDeclaration,
  use: AponiaDecoratorUse,
  bindings: AponiaDecoratorBindings,
  filePath: string,
  isGlobal?: boolean,
): AnalyzedModule {
  const description = describeDecoratorUse(use, filePath);
  const options = readOnlyArgument(use, description, "exactly one options object");
  const collections = readModuleCollections(options, bindings, description, filePath);
  const dependencies = readDependencies(declaration, bindings, filePath);

  return Object.freeze({
    className: readClassName(declaration),
    ...(isGlobal ? { global: true } : {}),
    imports: collections.imports,
    controllers: collections.controllers,
    providers: collections.providers,
    exports: collections.exports,
    dependencies: dependencies.dependencies,
    collectionUnreadable: collections.reasons,
    unreadable: Object.freeze([...collections.reasons, ...dependencies.reasons]),
  });
}

/** Reads one class into an injectable declaration when `@Injectable()` decorates it. */
function analyzeInjectable(
  declaration: ClassDeclaration,
  use: AponiaDecoratorUse,
  bindings: AponiaDecoratorBindings,
  filePath: string,
): AnalyzedInjectable {
  if (use.arguments.length > 0) {
    throw new Error(`${describeDecoratorUse(use, filePath)} must not declare arguments.`);
  }

  const dependencies = readDependencies(declaration, bindings, filePath);

  return Object.freeze({
    className: readClassName(declaration),
    dependencies: dependencies.dependencies,
    unreadable: dependencies.reasons,
  });
}

/**
 * Reads one class into a gateway declaration when Aponia's `@WebSocketGateway`
 * decorates it.
 *
 * The path comes from the class decorator and the handlers and server properties
 * from the member decorators, which is the whole of what the runtime discovers
 * by reflecting on a gateway. A gateway a generated module declares states the
 * same facts as data, and a consumer therefore has to read them here: a plan
 * that dropped a handler would answer for the application with a silent gap.
 */
function analyzeGateway(
  declaration: ClassDeclaration,
  use: AponiaDecoratorUse,
  bindings: AponiaDecoratorBindings,
  filePath: string,
): AnalyzedGateway {
  const description = describeDecoratorUse(use, filePath);
  if (use.arguments.length > 1) {
    throw new Error(`${description} must declare at most one path or options object.`);
  }

  const options = readGatewayOptions(use.arguments.at(0), description);
  const dependencies = readDependencies(declaration, bindings, filePath);
  const handlers = readGatewayHandlers(declaration, bindings, filePath);
  const serverProperties = readGatewayServerProperties(declaration, bindings, filePath);
  const reasons = [
    ...options.reasons,
    ...dependencies.reasons,
    ...handlers.reasons,
    ...serverProperties.reasons,
  ];

  return Object.freeze({
    className: readClassName(declaration),
    path: options.path,
    maxPayloadLength: options.maxPayloadLength,
    guards: options.guards,
    origins: options.origins,
    idleTimeoutMs: options.idleTimeoutMs,
    sendPings: options.sendPings,
    dependencies: dependencies.dependencies,
    handlers: handlers.handlers,
    serverProperties: serverProperties.properties,
    unreadable: Object.freeze(reasons),
  });
}

/** The handlers one gateway class declares, and why any could not be read. */
interface GatewayHandlersReading {
  readonly handlers: readonly AnalyzedGatewayHandler[];
  readonly reasons: readonly string[];
}

/**
 * Reads the message handlers a gateway class declares.
 *
 * Only the class's own methods are read, which is what the runtime discovers
 * too: `@SubscribeMessage()` writes its metadata on the prototype it decorates
 * and the platform reads own metadata, so a handler a base class declares is not
 * a handler of the gateway that extends it.
 */
function readGatewayHandlers(
  declaration: ClassDeclaration,
  bindings: AponiaDecoratorBindings,
  filePath: string,
): GatewayHandlersReading {
  const handlers: AnalyzedGatewayHandler[] = [];
  const reasons: string[] = [];

  for (const method of declaration.getMethods()) {
    // A static method never reaches the runtime: `@SubscribeMessage()` throws
    // while the class is being defined, because it decorates the constructor
    // rather than the prototype.
    if (method.isStatic()) {
      continue;
    }

    const readings = readGatewayHandler(method, bindings, filePath);
    if (readings === undefined) {
      continue;
    }
    if (readings.handler !== undefined) {
      handlers.push(readings.handler);
    }
    reasons.push(...readings.reasons);
  }

  return Object.freeze({
    handlers: Object.freeze(handlers),
    reasons: Object.freeze(reasons),
  });
}

/**
 * Reads one gateway method.
 *
 * A method with no `@SubscribeMessage()` is not a handler, and is skipped rather
 * than reported: the runtime registers message handlers and nothing else, and a
 * lifecycle method such as `afterInit` is discovered from the instance when the
 * gateway is bound.
 */
function readGatewayHandler(
  method: MethodDeclaration,
  bindings: AponiaDecoratorBindings,
  filePath: string,
):
  | { readonly handler: AnalyzedGatewayHandler | undefined; readonly reasons: readonly string[] }
  | undefined {
  const uses = method
    .getDecorators()
    .map((decorator) => readDecoratorUse(decorator, bindings))
    .filter((use) => use !== undefined);
  const events = uses.filter((use) => use.name === subscribeMessageDecoratorName);
  if (events.length === 0) {
    return undefined;
  }

  const name = readMemberName(method);
  const description = `@${subscribeMessageDecoratorName} on ${describeMember(method, filePath)}`;
  if (events.length > 1) {
    return {
      handler: undefined,
      reasons: Object.freeze([
        `${description} declares more than one event, and a generated gateway states one handler per method.`,
      ]),
    };
  }

  const event = readSubscribeEvent(events[0]!, description);
  const parameters = readGatewayParameters(method, bindings, description);
  const reasons = [...(event.reason === undefined ? [] : [event.reason]), ...parameters.reasons];
  if (name === undefined) {
    reasons.push(
      `${description} is declared under a name that is not a plain property key, so a generated gateway cannot look it up.`,
    );
  }
  if (event.value === undefined || name === undefined) {
    return { handler: undefined, reasons: Object.freeze(reasons) };
  }

  return {
    handler: Object.freeze({
      event: event.value,
      propertyKey: name,
      parameters: parameters.parameters,
    }),
    reasons: Object.freeze(reasons),
  };
}

/** The event one `@SubscribeMessage()` declares, or why it could not be read. */
function readSubscribeEvent(use: AponiaDecoratorUse, description: string): NodeReading {
  const argument = use.arguments.at(0);
  return use.arguments.length === 1 && Node.isStringLiteral(argument)
    ? { value: argument.getLiteralValue(), reason: undefined }
    : {
        value: undefined,
        reason: `${description} declares an event this analysis cannot read statically.`,
      };
}

/**
 * Reads the parameters one handler's WebSocket decorators bind.
 *
 * A parameter with no such decorator is left out, which is what the platform
 * passes it: the invoker emits one argument per decorated parameter, so an
 * undecorated parameter receives `undefined` from both paths.
 */
function readGatewayParameters(
  method: MethodDeclaration,
  bindings: AponiaDecoratorBindings,
  description: string,
): {
  readonly parameters: readonly AnalyzedGatewayParameter[];
  readonly reasons: readonly string[];
} {
  const parameters: AnalyzedGatewayParameter[] = [];
  const reasons: string[] = [];

  for (const [index, parameter] of method.getParameters().entries()) {
    const uses = parameter
      .getDecorators()
      .map((decorator) => readDecoratorUse(decorator, bindings))
      .filter((use) => use !== undefined)
      .filter(
        (use) => use.name === messageBodyDecoratorName || use.name === connectedSocketDecoratorName,
      );
    if (uses.length === 0) {
      continue;
    }
    if (uses.length > 1) {
      reasons.push(
        `${description} binds the parameter at index ${index} more than once, which the platform rejects at startup.`,
      );
      continue;
    }

    const use = uses[0]!;
    if (use.name === connectedSocketDecoratorName) {
      if (use.arguments.length > 0) {
        reasons.push(
          `${description} declares @${connectedSocketDecoratorName}(...) with arguments.`,
        );
        continue;
      }
      parameters.push(Object.freeze({ index, kind: "connected-socket", property: undefined }));
      continue;
    }

    const property = readMessageBodyProperty(use, index, description);
    if (property.reason !== undefined) {
      reasons.push(property.reason);
      continue;
    }
    parameters.push(Object.freeze({ index, kind: "message-body", property: property.value }));
  }

  return Object.freeze({
    parameters: Object.freeze(parameters),
    reasons: Object.freeze(reasons),
  });
}

/** The property one `@MessageBody()` names, or why it could not be read. */
function readMessageBodyProperty(
  use: AponiaDecoratorUse,
  index: number,
  description: string,
): NodeReading {
  const argument = use.arguments.at(0);
  if (argument === undefined) {
    return { value: undefined, reason: undefined };
  }
  if (use.arguments.length === 1 && Node.isStringLiteral(argument)) {
    return { value: argument.getLiteralValue(), reason: undefined };
  }

  return {
    value: undefined,
    reason: `${description} binds the parameter at index ${index} to a message property this analysis cannot read statically.`,
  };
}

/**
 * Reads the instance properties `@WebSocketServer()` marks.
 *
 * The property is where the platform writes the root application, so a name it
 * cannot reproduce is reported: a plan that dropped one would leave the property
 * `undefined` where the decorator path assigns the server.
 */
function readGatewayServerProperties(
  declaration: ClassDeclaration,
  bindings: AponiaDecoratorBindings,
  filePath: string,
): { readonly properties: readonly string[]; readonly reasons: readonly string[] } {
  const properties: string[] = [];
  const reasons: string[] = [];

  for (const property of declaration.getProperties()) {
    const uses = property
      .getDecorators()
      .map((decorator) => readDecoratorUse(decorator, bindings))
      .filter((use) => use !== undefined && use.name === webSocketServerDecoratorName);
    if (uses.length === 0) {
      continue;
    }

    const name = readMemberName(property);
    if (name === undefined) {
      reasons.push(
        `@${webSocketServerDecoratorName} on ${describeMember(property, filePath)} is declared under a name that is not a plain property key, so a generated gateway cannot assign it.`,
      );
      continue;
    }

    properties.push(name);
  }

  return Object.freeze({
    properties: Object.freeze(properties),
    reasons: Object.freeze(reasons),
  });
}

/**
 * Reads one class into a validation model when Aponia's `@Validation` decorates
 * it, folding the model file's own constants into the validator it declares.
 */
function analyzeValidationModel(
  declaration: ClassDeclaration,
  use: AponiaDecoratorUse,
  constants: ReadonlyMap<string, Node>,
  filePath: string,
): AnalyzedValidationModel {
  const className = readClassName(declaration);
  const description = `The validator of the model ${className} in ${filePath}`;
  const validator = readOnlyArgument(
    use,
    `@${validationDecoratorName} on ${describeClass(declaration, filePath)}`,
    "exactly one validator",
  );
  const inlined = inlineModelConstants(validator, constants, [], description);

  return Object.freeze({
    className,
    validator: inlined.expression,
    unreadable: Object.freeze(inlined.reason === undefined ? [] : [inlined.reason]),
  });
}

/**
 * The module-scope constants a validator may read by name.
 *
 * A generated module can import what a file exports and copy an expression
 * verbatim, but a module-private binding has no second copy: nothing outside the
 * file that declares it can name it. A `@Validation()` model is written into
 * another file, so its validator has to carry those constants with it.
 *
 * Only `const` declarations qualify. A `let` or a `var` can be reassigned after
 * the decorator ran, so its initializer is not necessarily the value the
 * validator read, and a binding a generated module inlined there would be a
 * guess rather than the value the application has.
 */
function readModelConstants(sourceFile: SourceFile): ReadonlyMap<string, Node> {
  const constants = new Map<string, Node>();

  for (const statement of sourceFile.getVariableStatements()) {
    if (statement.isExported() || statement.getDeclarationKind() !== "const") {
      continue;
    }

    for (const declaration of statement.getDeclarations()) {
      const nameNode = declaration.getNameNode();
      const initializer = declaration.getInitializer();
      if (Node.isIdentifier(nameNode) && initializer !== undefined) {
        constants.set(nameNode.getText(), initializer);
      }
    }
  }

  return constants;
}

/**
 * Rewrites one validator expression so that every module-private constant it
 * reads is replaced by what that constant was initialized with.
 *
 * The substitution is recursive because a constant may read another one —
 * `t.Partial(createUserSchema)` is the shape this exists for — and a cycle among
 * them is reported rather than followed: a binding that reads itself cannot
 * produce a value at all, so there is nothing to copy.
 */
function inlineModelConstants(
  node: Node,
  constants: ReadonlyMap<string, Node>,
  inlining: readonly string[],
  description: string,
): ValidationReading {
  const substitutions: SourceSubstitution[] = [];

  for (const identifier of readExpressionValueNames(node)) {
    const name = identifier.getText();
    const initializer = constants.get(name);
    if (initializer === undefined) {
      continue;
    }
    if (inlining.includes(name)) {
      return {
        expression: undefined,
        reason: `${description} reads "${name}" through a cycle of constants, which cannot be resolved.`,
      };
    }

    const nested = inlineModelConstants(initializer, constants, [...inlining, name], description);
    if (nested.expression === undefined) {
      return nested;
    }
    substitutions.push({ identifier, text: nested.expression });
  }

  return {
    expression: substituteExpression(node, substitutions),
    reason: undefined,
  };
}

/** A value the analysis read, or why it could not read one. */
interface NodeReading {
  readonly value: string | undefined;
  readonly reason: string | undefined;
}

/** A validator expression, or why the analysis could not reproduce it. */
interface ValidationReading {
  readonly expression: string | undefined;
  readonly reason: string | undefined;
}

/**
 * Reads the collections one `@Module()` options object declares.
 *
 * A collection that is not an array literal cannot be read, and it is reported
 * rather than treated as empty: the runtime accepts any array value, so an empty
 * result here would be indistinguishable from a module that declares nothing.
 */
function readModuleCollections(
  options: Node,
  bindings: AponiaDecoratorBindings,
  description: string,
  filePath: string,
): ModuleCollectionsReading {
  const imports: AnalyzedModuleEntry[] = [];
  const controllers: AnalyzedModuleEntry[] = [];
  const providers: AnalyzedModuleEntry[] = [];
  const exports: AnalyzedModuleEntry[] = [];
  const reasons: string[] = [];
  const collections: Record<ModuleCollectionName, AnalyzedModuleEntry[]> = {
    imports,
    controllers,
    providers,
    exports,
  };

  if (Node.isObjectLiteralExpression(options)) {
    for (const property of options.getProperties()) {
      if (Node.isSpreadAssignment(property)) {
        reasons.push(
          `${description} spreads its options, which may declare collections this analysis cannot read.`,
        );
        continue;
      }

      const name = readPropertyName(property);
      if (name === undefined) {
        reasons.push(`${description} declares an option this analysis cannot read statically.`);
        continue;
      }
      if (!isModuleCollectionName(name)) {
        continue;
      }

      readModuleCollection(
        property,
        name,
        collections[name],
        bindings,
        description,
        reasons,
        filePath,
      );
    }
  } else {
    reasons.push(
      `${description} declares options this analysis cannot read statically; write the object literal inline.`,
    );
  }

  return Object.freeze({
    imports: Object.freeze(imports),
    controllers: Object.freeze(controllers),
    providers: Object.freeze(providers),
    exports: Object.freeze(exports),
    reasons: Object.freeze(reasons),
  });
}

/**
 * Whether a name is one of the collections `@Module()` reads. Every other key is
 * dropped by the runtime, so a property that declares none of them is ignored
 * here too.
 */
function isModuleCollectionName(name: string): name is ModuleCollectionName {
  return moduleCollectionNames.some((entry) => entry === name);
}

/**
 * The name a property assigns, or `undefined` when it has none this analysis can
 * read.
 *
 * A computed name is a run-time value, so which option it assigns is unknown,
 * and a method or accessor assigns a function rather than a value. Both are
 * reported by the caller: they could be assigning any collection, and treating
 * them as absent would make the module look like one that declares nothing.
 */
function readPropertyName(property: ObjectLiteralElementLike): string | undefined {
  if (!Node.isPropertyAssignment(property) && !Node.isShorthandPropertyAssignment(property)) {
    return undefined;
  }

  // Widened so the computed-name test below is a real narrowing rather than a
  // comparison the declared node union already answers.
  const nameNode: Node = property.getNameNode();
  if (Node.isComputedPropertyName(nameNode)) {
    return undefined;
  }

  return Node.isStringLiteral(nameNode) ? nameNode.getLiteralValue() : nameNode.getText();
}

/**
 * Reads one collection of a `@Module()` options object element by element.
 *
 * A shorthand property carries its value as a variable rather than in the
 * literal, so it cannot be read either, and it is reported for the same reason a
 * non-literal value is.
 */
function readModuleCollection(
  property: ObjectLiteralElementLike,
  name: ModuleCollectionName,
  entries: AnalyzedModuleEntry[],
  bindings: AponiaDecoratorBindings,
  description: string,
  reasons: string[],
  filePath: string,
): void {
  if (!Node.isPropertyAssignment(property)) {
    reasons.push(`${description} declares "${name}" outside its options literal.`);
    return;
  }

  const initializer = property.getInitializer();
  if (!Node.isArrayLiteralExpression(initializer)) {
    reasons.push(
      `${description} must declare "${name}" as an array literal to be read statically.`,
    );
    return;
  }

  for (const element of initializer.getElements()) {
    const entry = readModuleEntry(element, bindings, description, name === "exports", filePath);
    entries.push(entry);
    if (entry.unreadable !== undefined) {
      reasons.push(entry.unreadable);
    }
  }
}

/**
 * Reads one element of a module collection.
 *
 * `imports`, `controllers`, and `providers` accept any expression the emitter can
 * copy into generated source: an identifier, a property access, or a call such
 * as `provideValue(...)`. `exports` names tokens, whose readable forms are
 * narrower — see {@link readToken}.
 *
 * A call that is a dynamic module registration carries the registration with
 * it, so the emitter can replay the call instead of declining the module for
 * naming a value no declaration in the project defines.
 */
function readModuleEntry(
  element: Expression,
  bindings: AponiaDecoratorBindings,
  description: string,
  tokenPosition: boolean,
  filePath: string,
): AnalyzedModuleEntry {
  const expression = element.getText();
  if (Node.isSpreadElement(element)) {
    return unreadableEntry(
      expression,
      `${description} spreads a collection element, which this analysis cannot read.`,
    );
  }

  if (tokenPosition) {
    return readToken(element, bindings) === undefined
      ? unreadableEntry(expression, unreadableTokenReason(description))
      : Object.freeze({ expression, unreadable: undefined });
  }

  if (Node.isCallExpression(element)) {
    const registration = readDynamicRegistrationCall(element, bindings, filePath);
    if (registration !== undefined) {
      return Object.freeze({
        expression,
        unreadable: registration.declineCode === undefined ? undefined : registration.declineReason,
        registration,
      });
    }
  }

  return isCopyableExpression(element)
    ? Object.freeze({ expression, unreadable: undefined })
    : unreadableEntry(
        expression,
        `${description} declares an expression this analysis cannot read statically.`,
      );
}

/**
 * Reads the dynamic module registrations a file binds to top-level `const`
 * declarations, in declaration order.
 *
 * Only `const` qualifies, for the same reason only `const` qualifies for a
 * folded validation-model constant: a `let` or a `var` can be reassigned after
 * the registration ran, so its initializer is not necessarily the value the
 * application imports. A binding is recorded whether or not its file exports
 * it; whether the generated module can import it is the emitter's question,
 * answered from the file's own imports.
 */
function readDynamicModuleBindings(
  sourceFile: SourceFile,
  bindings: AponiaDecoratorBindings,
  filePath: string,
): readonly AnalyzedDynamicModuleBinding[] {
  const found: AnalyzedDynamicModuleBinding[] = [];

  for (const statement of sourceFile.getVariableStatements()) {
    if (statement.getDeclarationKind() !== "const") {
      continue;
    }

    for (const declaration of statement.getDeclarations()) {
      const nameNode = declaration.getNameNode();
      const initializer = declaration.getInitializer();
      if (
        !Node.isIdentifier(nameNode) ||
        initializer === undefined ||
        !Node.isCallExpression(initializer)
      ) {
        continue;
      }

      const registration = readDynamicRegistrationCall(initializer, bindings, filePath);
      if (registration === undefined) {
        continue;
      }
      found.push(Object.freeze({ name: nameNode.getText(), registration }));
    }
  }

  return Object.freeze(found);
}

/**
 * Reads the native plugin imports a file binds to top-level `const`
 * declarations.
 *
 * A binding is a `const` initialized with a `definePlugin(...)` call, where
 * `definePlugin` is the name the file imports from
 * `@aponiajs/platform-elysia` — an alias still resolves, and a same-named
 * import from another package is not Aponia's. Only `const` qualifies, for
 * the same reason only a `const` qualifies for a dynamic registration
 * binding: a `let` or a `var` can be reassigned after the call ran, so its
 * initializer is not necessarily the value the application imports.
 */
function readPluginImportBindings(sourceFile: SourceFile): readonly AnalyzedPluginImportBinding[] {
  const localName = definePluginLocalName(sourceFile);
  if (localName === undefined) {
    return Object.freeze([]);
  }
  const exported = sourceFile.getExportedDeclarations();
  const found: AnalyzedPluginImportBinding[] = [];

  for (const statement of sourceFile.getVariableStatements()) {
    if (statement.getDeclarationKind() !== "const") {
      continue;
    }

    for (const declaration of statement.getDeclarations()) {
      const nameNode = declaration.getNameNode();
      const initializer = declaration.getInitializer();
      if (
        !Node.isIdentifier(nameNode) ||
        initializer === undefined ||
        !Node.isCallExpression(initializer)
      ) {
        continue;
      }
      const callee = initializer.getExpression();
      if (!Node.isIdentifier(callee) || callee.getText() !== localName) {
        continue;
      }
      found.push(
        Object.freeze({
          name: nameNode.getText(),
          exported: exported.has(nameNode.getText()),
        }),
      );
    }
  }

  return Object.freeze(found);
}

/** The local name a file imports `definePlugin` under, or `undefined` when it imports none. */
function definePluginLocalName(sourceFile: SourceFile): string | undefined {
  for (const declaration of sourceFile.getImportDeclarations()) {
    if (declaration.getModuleSpecifierValue() !== platformElysiaSpecifier) {
      continue;
    }
    for (const namedImport of declaration.getNamedImports()) {
      if (namedImport.getName() === definePluginName) {
        return namedImport.getAliasNode()?.getText() ?? definePluginName;
      }
    }
  }
  return undefined;
}

/**
 * Reads one call as a dynamic module registration, or `undefined` when the
 * call is not one.
 *
 * Recognition is syntactic: a property-access callee whose method is one of
 * the six registration names. The module class itself is never checked here —
 * it may come from any package — because whether the generated module can
 * import it is the emitter's question. A registration that cannot be recorded
 * is still returned, carrying its decline code, so the caller reports the
 * module instead of treating the call as an ordinary copyable expression.
 */
function readDynamicRegistrationCall(
  call: CallExpression,
  bindings: AponiaDecoratorBindings,
  filePath: string,
): AnalyzedDynamicModuleRegistration | undefined {
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) {
    return undefined;
  }

  const method = callee.getName();
  if (!isDynamicRegistrationMethod(method)) {
    return undefined;
  }

  const moduleClass = callee.getExpression().getText();
  const source = call.getText();
  const kind: "sync" | "async" = method.endsWith("Async") ? "async" : "sync";
  const description = `${moduleClass}.${method}(...) in ${filePath}`;
  const args = call.getArguments();
  if (args.length > 1) {
    return declinedRegistration(
      moduleClass,
      method,
      kind,
      source,
      "DYNAMIC_OPTIONS_ARITY",
      `${description} declares ${args.length} arguments, and a generated module replays a registration with at most one options argument.`,
    );
  }

  return kind === "sync"
    ? readSyncRegistration(moduleClass, method, source, args.at(0), description)
    : readAsyncRegistration(moduleClass, method, source, args.at(0), bindings, description);
}

function isDynamicRegistrationMethod(method: string): method is DynamicRegistrationMethod {
  return (dynamicRegistrationMethods as readonly string[]).includes(method);
}

/**
 * Reads a synchronous registration's options.
 *
 * No argument is a registration with default options. One object literal is
 * recorded as its exact text. `forFeature` alone also takes a factory
 * function, recorded the same way. Anything else — a variable, a call result,
 * a function where a literal belongs — cannot be recorded, because the value
 * only exists at run time.
 */
function readSyncRegistration(
  moduleClass: string,
  method: DynamicRegistrationMethod,
  source: string,
  argument: Node | undefined,
  description: string,
): AnalyzedDynamicModuleRegistration {
  const kind = "sync" as const;
  if (argument === undefined) {
    return recordedSyncRegistration(moduleClass, method, source, {
      form: "empty",
      options: undefined,
    });
  }

  if (Node.isObjectLiteralExpression(argument)) {
    const importMeta = readsImportMeta(argument);
    if (importMeta !== undefined) {
      return declinedRegistration(
        moduleClass,
        method,
        kind,
        source,
        "DYNAMIC_OPTIONS_UNREADABLE",
        importMeta,
      );
    }
    return recordedSyncRegistration(moduleClass, method, source, {
      form: "literal",
      options: argument.getText(),
    });
  }

  if (
    method === "forFeature" &&
    (Node.isArrowFunction(argument) || Node.isFunctionExpression(argument))
  ) {
    const importMeta = readsImportMeta(argument);
    if (importMeta !== undefined) {
      return declinedRegistration(
        moduleClass,
        method,
        kind,
        source,
        "DYNAMIC_OPTIONS_UNREADABLE",
        importMeta,
      );
    }
    return recordedSyncRegistration(moduleClass, method, source, {
      form: "function",
      options: argument.getText(),
    });
  }

  return declinedRegistration(
    moduleClass,
    method,
    kind,
    source,
    "DYNAMIC_OPTIONS_NOT_LITERAL",
    `${description} declares options this analysis cannot read statically; write the object literal inline.`,
  );
}

/**
 * Reads an asynchronous registration's options into the structured plan.
 *
 * The options object is recorded twice: as its exact text, which the emitter
 * replays, and as the arm, factory, and inject tokens below, which a
 * build-time dependency-injection planner reads without re-parsing the call.
 * The text alone would be enough to replay the call, but a planner that only
 * had the text would have to parse it again to learn which tokens the factory
 * needs — which is the work this record exists to do once.
 */
function readAsyncRegistration(
  moduleClass: string,
  method: DynamicRegistrationMethod,
  source: string,
  argument: Node | undefined,
  bindings: AponiaDecoratorBindings,
  description: string,
): AnalyzedDynamicModuleRegistration {
  const kind = "async" as const;
  if (argument === undefined || !Node.isObjectLiteralExpression(argument)) {
    return declinedRegistration(
      moduleClass,
      method,
      kind,
      source,
      "DYNAMIC_ASYNC_OPTIONS_NOT_LITERAL",
      `${description} must declare its async options as one object literal to be recorded.`,
    );
  }

  const importMeta = readsImportMeta(argument);
  if (importMeta !== undefined) {
    return declinedRegistration(
      moduleClass,
      method,
      kind,
      source,
      "DYNAMIC_OPTIONS_UNREADABLE",
      importMeta,
    );
  }

  const properties = argument.getProperties();
  if (
    properties.some(
      (property) => Node.isSpreadAssignment(property) || readPropertyName(property) === undefined,
    )
  ) {
    return declinedRegistration(
      moduleClass,
      method,
      kind,
      source,
      "DYNAMIC_ASYNC_OPTIONS_NOT_LITERAL",
      `${description} spreads its async options or declares a key this analysis cannot name, so its arm cannot be read statically.`,
    );
  }

  const arms = (["useFactory", "useClass", "useExisting"] as const).filter((arm) =>
    properties.some((property) => readPropertyName(property) === arm),
  );
  if (arms.length === 0) {
    return declinedRegistration(
      moduleClass,
      method,
      kind,
      source,
      "DYNAMIC_ASYNC_ARM_MISSING",
      `${description} states none of useFactory, useClass, or useExisting, so there is no factory to record.`,
    );
  }
  if (arms.length > 1) {
    return declinedRegistration(
      moduleClass,
      method,
      kind,
      source,
      "DYNAMIC_ASYNC_ARM_AMBIGUOUS",
      `${description} states more than one of useFactory, useClass, and useExisting, so there is no single arm to record.`,
    );
  }

  const arm = arms[0] as DynamicAsyncArm;
  const options = argument.getText();
  const factory = readAsyncFactory(moduleClass, method, source, argument, arm, description);
  if (factory.registration !== undefined) {
    return factory.registration;
  }

  const inject = readAsyncInject(moduleClass, method, source, argument, bindings, description);
  if (inject.registration !== undefined) {
    return inject.registration;
  }

  const imports = readAsyncImports(moduleClass, method, source, argument, description);
  if (imports.registration !== undefined) {
    return imports.registration;
  }

  const asyncOptions: AnalyzedDynamicAsyncOptions = Object.freeze({
    arm,
    factory: factory.value,
    factoryClass: factory.factoryClass,
    existing: factory.existing,
    inject: Object.freeze(inject.tokens),
    imports: Object.freeze(imports.entries),
    options,
  });

  return Object.freeze({
    moduleClass,
    method,
    kind,
    source,
    sync: undefined,
    async: asyncOptions,
    declineCode: undefined,
    declineReason: undefined,
  });
}

/**
 * Reads the arm's factory value.
 *
 * A `useFactory` is a function the generated module can call, so an arrow or
 * function expression, an identifier naming a function, or a property access
 * naming one all qualify. A `useClass` or `useExisting` names a class or a
 * provider, so only an identifier or a property access qualifies there — a
 * call result would be a value, not a class the container can construct.
 */
function readAsyncFactory(
  moduleClass: string,
  method: DynamicRegistrationMethod,
  source: string,
  options: ObjectLiteralExpression,
  arm: DynamicAsyncArm,
  description: string,
): {
  readonly value: string | undefined;
  readonly factoryClass: string | undefined;
  readonly existing: string | undefined;
  readonly registration: AnalyzedDynamicModuleRegistration | undefined;
} {
  const noFactory = Object.freeze({
    value: undefined,
    factoryClass: undefined,
    existing: undefined,
    registration: undefined,
  });
  const property = options.getProperties().find((entry) => readPropertyName(entry) === arm);
  // The arm was detected by name above, so its property exists and carries a
  // value; a method shorthand cannot reach this line, because its key is one
  // the analysis cannot name and the options were already declined.
  const value = property === undefined ? undefined : readRegistrationOptionValue(property);

  if (arm === "useFactory") {
    return Node.isArrowFunction(value) ||
      Node.isFunctionExpression(value) ||
      Node.isIdentifier(value) ||
      Node.isPropertyAccessExpression(value)
      ? Object.freeze({ ...noFactory, value: value.getText() })
      : Object.freeze({
          ...noFactory,
          registration: declinedRegistration(
            moduleClass,
            method,
            "async",
            source,
            "DYNAMIC_FACTORY_NOT_COPYABLE",
            `${description} declares a useFactory this analysis cannot copy into a generated module; use an arrow function, a function, or a named factory.`,
          ),
        });
  }

  if (Node.isIdentifier(value) || Node.isPropertyAccessExpression(value)) {
    return arm === "useClass"
      ? Object.freeze({ ...noFactory, factoryClass: value.getText() })
      : Object.freeze({ ...noFactory, existing: value.getText() });
  }

  return Object.freeze({
    ...noFactory,
    registration: declinedRegistration(
      moduleClass,
      method,
      "async",
      source,
      arm === "useClass"
        ? "DYNAMIC_FACTORY_CLASS_NOT_IMPORTABLE"
        : "DYNAMIC_EXISTING_NOT_IMPORTABLE",
      arm === "useClass"
        ? `${description} declares a useClass that is not a class reference, so a generated module cannot name it.`
        : `${description} declares a useExisting that is not a provider reference, so a generated module cannot name it.`,
    ),
  });
}

/**
 * Reads the `inject` tokens a `useFactory` resolves, in order.
 *
 * The tokens take the same readable forms `@Inject()` takes — a class
 * reference, a string literal, a `Symbol.for(...)` call, or a direct
 * `createToken(...)` call — because the generated module has to name the same
 * tokens. `inject` on the other arms is not read: `ModuleAsyncOptions` does
 * not declare it there, and the verbatim options text the emitter replays
 * already carries whatever the application wrote.
 */
function readAsyncInject(
  moduleClass: string,
  method: DynamicRegistrationMethod,
  source: string,
  options: ObjectLiteralExpression,
  bindings: AponiaDecoratorBindings,
  description: string,
): {
  readonly tokens: readonly AnalyzedToken[];
  readonly registration: AnalyzedDynamicModuleRegistration | undefined;
} {
  const noInject = Object.freeze({
    tokens: Object.freeze([]) as readonly AnalyzedToken[],
    registration: undefined as AnalyzedDynamicModuleRegistration | undefined,
  });
  const property = options.getProperties().find((entry) => readPropertyName(entry) === "inject");
  const value = property === undefined ? undefined : readRegistrationOptionValue(property);
  if (value === undefined) {
    return noInject;
  }

  const decline = (reason: string): AnalyzedDynamicModuleRegistration =>
    declinedRegistration(
      moduleClass,
      method,
      "async",
      source,
      "DYNAMIC_INJECT_TOKEN_NOT_IMPORTABLE",
      reason,
    );

  if (!Node.isArrayLiteralExpression(value)) {
    return Object.freeze({
      ...noInject,
      registration: decline(
        `${description} must declare "inject" as an array literal of tokens to be recorded.`,
      ),
    });
  }

  const tokens: AnalyzedToken[] = [];
  for (const element of value.getElements()) {
    if (Node.isSpreadElement(element)) {
      return Object.freeze({
        ...noInject,
        registration: decline(
          `${description} spreads its "inject" list, which this analysis cannot read statically.`,
        ),
      });
    }
    const token = readToken(element, bindings);
    if (token === undefined) {
      return Object.freeze({
        ...noInject,
        registration: decline(unreadableTokenReason(description)),
      });
    }
    tokens.push(token);
  }

  return Object.freeze({ tokens: Object.freeze(tokens), registration: undefined });
}

/**
 * Reads the `imports` entries an async registration resolves against.
 *
 * Each entry is recorded as its exact text. An identifier names a module
 * class; a call is a nested registration, replayed with the rest of the
 * options. Anything else would have to be re-derived rather than copied.
 */
function readAsyncImports(
  moduleClass: string,
  method: DynamicRegistrationMethod,
  source: string,
  options: ObjectLiteralExpression,
  description: string,
): {
  readonly entries: readonly string[];
  readonly registration: AnalyzedDynamicModuleRegistration | undefined;
} {
  const noImports = Object.freeze({ entries: Object.freeze([]), registration: undefined });

  const property = options.getProperties().find((entry) => readPropertyName(entry) === "imports");
  const value = property === undefined ? undefined : readRegistrationOptionValue(property);
  if (value === undefined) {
    return noImports;
  }
  if (!Node.isArrayLiteralExpression(value)) {
    return Object.freeze({
      ...noImports,
      registration: declinedRegistration(
        moduleClass,
        method,
        "async",
        source,
        "DYNAMIC_ASYNC_IMPORT_NOT_RECORDABLE",
        `${description} must declare "imports" as an array literal of module references to be recorded.`,
      ),
    });
  }

  const entries: string[] = [];
  for (const element of value.getElements()) {
    if (!Node.isIdentifier(element) && !Node.isCallExpression(element)) {
      return Object.freeze({
        ...noImports,
        registration: declinedRegistration(
          moduleClass,
          method,
          "async",
          source,
          "DYNAMIC_ASYNC_IMPORT_NOT_RECORDABLE",
          `${description} declares an "imports" entry this analysis cannot record; use a module class or a registration call.`,
        ),
      });
    }
    entries.push(element.getText());
  }

  return Object.freeze({ entries: Object.freeze(entries), registration: undefined });
}

/** The value one async options property declares, or `undefined` when it declares none it can name. */
function readRegistrationOptionValue(property: ObjectLiteralElementLike): Node | undefined {
  return Node.isPropertyAssignment(property)
    ? property.getInitializer()
    : Node.isShorthandPropertyAssignment(property)
      ? property.getNameNode()
      : undefined;
}

/**
 * Whether recorded options read `import.meta`.
 *
 * The generated module lives elsewhere, so `import.meta.url` there names a
 * different file than it named where the application wrote it. A string that
 * merely mentions the text does not count: only a real meta-property does.
 */
function readsImportMeta(node: Node): string | undefined {
  let found = false;
  node.forEachDescendant((descendant) => {
    if (descendant.getKind() === SyntaxKind.MetaProperty) {
      found = true;
    }
  });
  return found
    ? "The recorded options read import.meta, which resolves against the generated file rather than the file that wrote it, so a generated module cannot copy them."
    : undefined;
}

function recordedSyncRegistration(
  moduleClass: string,
  method: DynamicRegistrationMethod,
  source: string,
  sync: AnalyzedDynamicSyncOptions,
): AnalyzedDynamicModuleRegistration {
  return Object.freeze({
    moduleClass,
    method,
    kind: "sync" as const,
    source,
    sync: Object.freeze(sync),
    async: undefined,
    declineCode: undefined,
    declineReason: undefined,
  });
}

function declinedRegistration(
  moduleClass: string,
  method: DynamicRegistrationMethod,
  kind: "sync" | "async",
  source: string,
  declineCode: DynamicModuleDeclineCode,
  reason: string,
): AnalyzedDynamicModuleRegistration {
  return Object.freeze({
    moduleClass,
    method,
    kind,
    source,
    sync: undefined,
    async: undefined,
    declineCode,
    declineReason: `[${declineCode}] ${reason}`,
  });
}

/**
 * Whether an element outside a token position is an expression the emitter can
 * write again. A conditional, an object literal, or any other computed value
 * would have to be re-derived rather than copied.
 */
function isCopyableExpression(element: Expression): boolean {
  return (
    Node.isIdentifier(element) ||
    Node.isPropertyAccessExpression(element) ||
    Node.isCallExpression(element)
  );
}

/**
 * Reads a token expression.
 *
 * A token has a static identity when the generated source can write the same
 * one: a bare identifier, which names the class or the binding the token is; a
 * string literal; a `Symbol.for(...)` call, which every copy of the application
 * resolves to the same symbol; and a direct `createToken(...)` call from
 * `@aponiajs/common`. A token built any other way has nothing to reproduce in
 * generated source, so it is reported instead of guessed at.
 */
function readToken(expression: Node, bindings: AponiaDecoratorBindings): AnalyzedToken | undefined {
  if (Node.isIdentifier(expression)) {
    return Object.freeze({ expression: expression.getText(), kind: "reference" });
  }

  if (Node.isStringLiteral(expression) || Node.isNoSubstitutionTemplateLiteral(expression)) {
    return Object.freeze({ expression: expression.getText(), kind: "string" });
  }

  if (Node.isCallExpression(expression)) {
    const callee = expression.getExpression();
    if (
      Node.isPropertyAccessExpression(callee) &&
      callee.getText() === "Symbol.for" &&
      Node.isStringLiteral(expression.getArguments()[0])
    ) {
      return Object.freeze({ expression: expression.getText(), kind: "symbol" });
    }

    if (readAponiaName(callee, bindings) === injectionTokenFactoryName) {
      return Object.freeze({ expression: expression.getText(), kind: "injection-token" });
    }
  }

  return undefined;
}

/**
 * Reads the path a `@WebSocketGateway()` decorator declares.
 *
 * The documented arities are `()`, `(path)`, and `(options)`. An omitted path
 * defaults to `/ws`, and an empty one is rejected here because the runtime
 * rejects it too. A path the analysis cannot read — a variable, a value read
 * from another object, an options key it cannot name — is reported rather than
 * defaulted, so a consumer declines the gateway instead of emitting a path the
 * application did not write.
 */
function readGatewayPath(argument: Node | undefined, description: string): GatewayPathReading {
  if (argument === undefined) {
    return { value: defaultGatewayPath, reason: undefined };
  }

  if (Node.isStringLiteral(argument)) {
    return {
      value: readGatewayPathLiteral(argument.getLiteralValue(), description),
      reason: undefined,
    };
  }

  if (!Node.isObjectLiteralExpression(argument)) {
    return unreadableGatewayPath(description);
  }

  const properties = argument.getProperties();
  if (properties.some((property) => readPropertyName(property) === undefined)) {
    return unreadableGatewayPath(description);
  }

  const pathProperty = properties.find((property) => readPropertyName(property) === "path");
  if (pathProperty === undefined) {
    return { value: defaultGatewayPath, reason: undefined };
  }

  const initializer = Node.isPropertyAssignment(pathProperty)
    ? pathProperty.getInitializer()
    : undefined;
  return Node.isStringLiteral(initializer)
    ? {
        value: readGatewayPathLiteral(initializer.getLiteralValue(), description),
        reason: undefined,
      }
    : unreadableGatewayPath(description);
}

/** The options one `@WebSocketGateway()` declares, and what could not be read. */
interface GatewayOptionsReading {
  readonly path: string | undefined;
  readonly maxPayloadLength: number | undefined;
  readonly guards: readonly string[];
  readonly origins: readonly string[];
  readonly idleTimeoutMs: number | undefined;
  readonly sendPings: boolean | undefined;
  readonly reasons: readonly string[];
}

/**
 * Reads the whole options object, not only its path.
 *
 * A generated gateway has to state the payload limit and the handshake guards
 * the decorator stated: dropping either would mount a socket the application did
 * not declare. A value the analysis cannot read statically is a reason, the same
 * way an unreadable path is.
 */
function readGatewayOptions(
  argument: Node | undefined,
  description: string,
): GatewayOptionsReading {
  const path = readGatewayPath(argument, description);
  if (argument === undefined || Node.isStringLiteral(argument)) {
    return {
      path: path.value,
      maxPayloadLength: undefined,
      guards: Object.freeze([]),
      origins: Object.freeze([]),
      idleTimeoutMs: undefined,
      sendPings: undefined,
      reasons: path.reason === undefined ? Object.freeze([]) : Object.freeze([path.reason]),
    };
  }
  if (!Node.isObjectLiteralExpression(argument)) {
    return {
      path: path.value,
      maxPayloadLength: undefined,
      guards: Object.freeze([]),
      origins: Object.freeze([]),
      idleTimeoutMs: undefined,
      sendPings: undefined,
      reasons: path.reason === undefined ? Object.freeze([]) : Object.freeze([path.reason]),
    };
  }

  const reasons: string[] = path.reason === undefined ? [] : [path.reason];
  let maxPayloadLength: number | undefined;
  let guards: string[] = [];
  let origins: string[] = [];
  let idleTimeoutMs: number | undefined;
  let sendPings: boolean | undefined;

  for (const property of argument.getProperties()) {
    const name = readPropertyName(property);
    if (name === undefined) {
      continue;
    }
    const initializer = Node.isPropertyAssignment(property) ? property.getInitializer() : undefined;
    if (name === "maxPayloadLength") {
      const value = Node.isNumericLiteral(initializer) ? initializer.getLiteralValue() : undefined;
      if (typeof value !== "number" || value <= 0 || !Number.isSafeInteger(value)) {
        reasons.push(`${description} must declare maxPayloadLength as a positive integer.`);
        continue;
      }
      maxPayloadLength = value;
      continue;
    }
    if (name === "guards") {
      if (!Node.isArrayLiteralExpression(initializer)) {
        reasons.push(`${description} declares guards this analysis cannot read statically.`);
        continue;
      }
      const elements = initializer.getElements();
      if (!elements.every((element) => Node.isIdentifier(element))) {
        reasons.push(`${description} declares guards this analysis cannot read statically.`);
        continue;
      }
      guards = elements.map((element) => element.getText());
      continue;
    }
    if (name === "origins") {
      const elements = Node.isArrayLiteralExpression(initializer)
        ? initializer.getElements()
        : undefined;
      if (
        elements === undefined ||
        elements.length === 0 ||
        !elements.every((element) => Node.isStringLiteral(element))
      ) {
        reasons.push(`${description} declares origins this analysis cannot read statically.`);
        continue;
      }
      origins = elements.map((element) => element.getLiteralValue());
      continue;
    }
    if (name === "idleTimeoutMs") {
      const value = Node.isNumericLiteral(initializer) ? initializer.getLiteralValue() : undefined;
      if (typeof value !== "number" || value <= 0 || !Number.isSafeInteger(value)) {
        reasons.push(`${description} must declare idleTimeoutMs as a positive integer.`);
        continue;
      }
      idleTimeoutMs = value;
      continue;
    }
    if (name === "sendPings") {
      const text = initializer?.getText();
      if (text !== "true" && text !== "false") {
        reasons.push(`${description} declares sendPings this analysis cannot read statically.`);
        continue;
      }
      sendPings = text === "true";
    }
  }

  return {
    path: path.value,
    maxPayloadLength,
    guards: Object.freeze(guards),
    origins: Object.freeze(origins),
    idleTimeoutMs,
    sendPings,
    reasons: Object.freeze(reasons),
  };
}

/**
 * Rejects an empty path for the same reason the runtime does, so the analysis
 * never reports a path the framework would refuse at startup.
 */
function readGatewayPathLiteral(path: string, description: string): string {
  if (path.length === 0) {
    throw new Error(`${description} must declare a non-empty path.`);
  }

  return path;
}

function unreadableGatewayPath(description: string): GatewayPathReading {
  return {
    value: undefined,
    reason: `${description} declares a path this analysis cannot read statically.`,
  };
}

/**
 * Reads the constructor dependencies the container resolves for a class.
 *
 * An explicit `@Inject()` token is read where the file names one, and the
 * declared parameter type is read otherwise, which is what the runtime falls
 * back to through `design:paramtypes`.
 *
 * A class that declares no constructor but extends another one inherits both,
 * and neither is visible from this file, so it is reported rather than read as a
 * class with no dependencies.
 */
function readDependencies(
  declaration: ClassDeclaration,
  bindings: AponiaDecoratorBindings,
  filePath: string,
): DependencyReading {
  // A class with overloaded constructors declares its implementation last, and
  // `design:paramtypes` is emitted from that signature, so the last declaration
  // is the one the container resolves.
  const constructor = declaration.getConstructors().at(-1);
  if (constructor === undefined) {
    const base = declaration.getExtends();
    return base === undefined
      ? noDependencies
      : Object.freeze({
          dependencies: noDependencies.dependencies,
          reasons: Object.freeze([
            `${describeClass(declaration, filePath)} declares no constructor but extends ` +
              `${base.getExpression().getText()}, so its dependencies come from a class this analysis does not read.`,
          ]),
        });
  }

  const dependencies: AnalyzedConstructorDependency[] = [];
  const reasons: string[] = [];
  for (const [index, parameter] of constructor.getParameters().entries()) {
    const dependency = readDependency(index, parameter, bindings, filePath);
    dependencies.push(dependency);
    if (dependency.source === "unreadable") {
      reasons.push(dependency.reason);
    }
  }

  return Object.freeze({
    dependencies: Object.freeze(dependencies),
    reasons: Object.freeze(reasons),
  });
}

/**
 * Reads one constructor parameter. A parameter carries its token either through
 * `@Inject()`, which wins, or through its declared type.
 */
function readDependency(
  index: number,
  parameter: ParameterDeclaration,
  bindings: AponiaDecoratorBindings,
  filePath: string,
): AnalyzedConstructorDependency {
  const usesOptional = parameter
    .getDecorators()
    .map((decorator) => readDecoratorUse(decorator, bindings))
    .some((use) => use?.name === "Optional");
  if (usesOptional) {
    return Object.freeze({
      index,
      source: "unreadable",
      reason: `The constructor parameter at index ${index} in ${filePath} is marked @Optional(); generated descriptors cannot carry optional dependencies yet, so this class boots from decorators.`,
    });
  }

  const injectUse = parameter
    .getDecorators()
    .map((decorator) => readDecoratorUse(decorator, bindings))
    .find((use) => use?.name === injectDecoratorName);
  if (injectUse !== undefined) {
    return readInjectedDependency(index, injectUse, bindings, filePath);
  }

  const typeNode = parameter.getTypeNode();
  return typeNode === undefined
    ? Object.freeze({
        index,
        source: "unreadable",
        reason: `The constructor parameter at index ${index} in ${filePath} declares no type and no @Inject() token.`,
      })
    : Object.freeze({ index, source: "type", type: typeNode.getText() });
}

/** Reads one `@Inject()` dependency, whose documented arity is one token. */
function readInjectedDependency(
  index: number,
  use: AponiaDecoratorUse,
  bindings: AponiaDecoratorBindings,
  filePath: string,
): AnalyzedConstructorDependency {
  const description = describeDecoratorUse(use, filePath);
  const argument = readOnlyArgument(use, description, "exactly one token");
  const token = readToken(argument, bindings);

  return token === undefined
    ? Object.freeze({
        index,
        source: "unreadable",
        reason: unreadableTokenReason(description),
      })
    : Object.freeze({ index, source: "inject", token });
}

/** Reads the only argument a decorator's documented arity allows. */
function readOnlyArgument(use: AponiaDecoratorUse, description: string, expectation: string): Node {
  const argument = use.arguments.at(0);
  if (use.arguments.length !== 1 || argument === undefined) {
    throw new Error(`${description} must declare ${expectation}.`);
  }

  return argument;
}

function unreadableEntry(expression: string, unreadable: string): AnalyzedModuleEntry {
  return Object.freeze({ expression, unreadable });
}

function unreadableTokenReason(description: string): string {
  return `${description} names a token this analysis cannot read statically; use a class reference, a string or Symbol.for(...) token, or createToken(...).`;
}

function readClassName(declaration: ClassDeclaration): string {
  return declaration.getName() ?? "";
}

/**
 * The property key a class member declares, or `undefined` when a generated
 * gateway cannot name it.
 *
 * A plan addresses a member by the key the runtime looks it up by —
 * `instance[propertyKey]` — so only a plain identifier can be written back. A
 * computed name reaches the analysis as its own source text, a string literal
 * keeps its quotes, and a private name is unreachable, so each of them is
 * reported instead of being copied into a key no member has.
 */
function readMemberName(member: MethodDeclaration | PropertyDeclaration): string | undefined {
  const name = member.getNameNode();
  return Node.isIdentifier(name) ? name.getText() : undefined;
}

/**
 * How one class member is named in a reported reason. The reasons this appears
 * in are sentences — `@SubscribeMessage on the method findAll in <file> declares
 * ...` — so the member is described rather than quoted.
 */
function describeMember(member: MethodDeclaration | PropertyDeclaration, filePath: string): string {
  const kind = Node.isMethodDeclaration(member) ? "method" : "property";
  return `the ${kind} ${member.getName()} in ${filePath}`;
}

function describeClass(declaration: ClassDeclaration, filePath: string): string {
  const name = declaration.getName();
  return name === undefined ? `The class in ${filePath}` : `The class ${name} in ${filePath}`;
}

function readDecoratorUse(
  decorator: Decorator,
  bindings: AponiaDecoratorBindings,
): AponiaDecoratorUse | undefined {
  const call = decorator.getCallExpression();
  if (!call) {
    return undefined;
  }

  const name = readAponiaName(call.getExpression(), bindings);
  return name === undefined ? undefined : { name, arguments: call.getArguments() };
}

/**
 * The name an expression binds to an `@aponiajs/common` export, or `undefined`
 * when the expression is not one. Mirrors `readDecoratorName` in
 * `controller-routes.ts`, generalized to any Aponia export so `createToken` is
 * resolved by the same rule its decorators are.
 */
function readAponiaName(
  expression: Expression,
  bindings: AponiaDecoratorBindings,
): string | undefined {
  if (Node.isIdentifier(expression)) {
    return bindings.imports.get(expression.getText());
  }

  if (Node.isPropertyAccessExpression(expression)) {
    const target = expression.getExpression();
    if (Node.isIdentifier(target) && bindings.namespaces.has(target.getText())) {
      return expression.getName();
    }
  }

  return undefined;
}

function describeDecoratorUse(use: AponiaDecoratorUse, filePath: string): string {
  return `@${use.name} in ${filePath}`;
}
