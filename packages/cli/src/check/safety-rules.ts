import {
  Node,
  Project,
  SyntaxKind,
  type ArrowFunction,
  type ClassDeclaration,
  type Decorator,
  type FunctionExpression,
  type Identifier,
  type MethodDeclaration,
  type SourceFile,
} from "ts-morph";
import { analyzeControllerRoutes } from "../generation/controller-routes.ts";
import { analyzeModuleDescriptors } from "../generation/module-descriptors.ts";

/**
 * The rule codes `aponia check` reports. One code per safety rule; the code
 * is stable across releases so a diagnostic can be searched and suppressed.
 *
 * Mirrors `SafetyRuleCode` in `@aponiajs/core`
 * (`packages/core/src/scanner/diagnostic-formatter.ts`): the union is
 * declared locally and must be kept in step with that source by hand. The
 * rendering is shared instead: `formatCompilerIssue` formats through the
 * one formatter in `@aponiajs/common`, the CLI's one import from the
 * runtime packages.
 */
export type SafetyRuleCode = "APO-E101" | "APO-E102" | "APO-E103" | "APO-E104" | "APO-E105";

/**
 * One safety finding `aponia check` reports, with everything a rustc-style
 * diagnostic needs: the rule, the location, the source line, and the fix.
 *
 * Mirrors `SafetyDiagnostic` in `@aponiajs/core`; the two shapes are kept in
 * step by hand, and `formatSafetyIssue` renders through the one formatter in
 * `@aponiajs/common`, so the layout cannot drift from
 * `formatSafetyDiagnostic` in that package.
 */
export interface SafetyIssue {
  /** The rule that fired, e.g. `APO-E101`. */
  readonly code: SafetyRuleCode;
  /** One line stating what is wrong. */
  readonly title: string;
  /** The source file, relative to the checked project root. */
  readonly file: string;
  /** The 1-based line the finding points at. */
  readonly line: number;
  /** The 1-based column the finding points at. */
  readonly column: number;
  /** How many characters the underline spans from `column`; the rest of the line when omitted. */
  readonly length?: number;
  /** The source line at `line`, without its line ending. */
  readonly snippet: string;
  /** The fix, written as an instruction. */
  readonly help: string;
}

/** One source file the check analyzes: its path relative to the project root and its text. */
export interface SafetySource {
  /** The file's path, relative to the checked project root. */
  readonly file: string;
  /** The file's full text. */
  readonly source: string;
}

const aponiaModuleSpecifier = "@aponiajs/common";
const lifetimesModuleSpecifier = "@aponiajs/lifetimes";
const noIssues: readonly SafetyIssue[] = Object.freeze([]);

/** What a source file imports from `@aponiajs/common`. */
interface AponiaBindings {
  /** Local name to exported name, so an aliased import still resolves. */
  readonly imports: ReadonlyMap<string, string>;
  readonly namespaces: ReadonlySet<string>;
}

/** A recognized decorator invocation and the arguments it was called with. */
interface DecoratorUse {
  readonly name: string;
  readonly arguments: readonly Node[];
}

/**
 * Analyzes sources for the five safety rules and returns every finding, in
 * file order and source order within a file.
 *
 * Analysis is static and exact where the framework's own analysis already is:
 * routes come from `analyzeControllerRoutes` and `@Validation()` models from
 * `analyzeModuleDescriptors`, so a route the build cannot read fails this
 * check with the same plain `Error` the build raises. The class-level rules
 * are a ts-morph walk over the same sources, and each rule documents the
 * pattern it recognizes and the approximation it makes, because TypeScript
 * has no borrow checker: this check catches known unsafe shapes at check
 * time, it does not prove a program safe.
 *
 * Two passes: the first collects the `@Validation()` model names of the whole
 * project, because a controller in one file may type its body with a model
 * another file declares; the second runs the per-file rules.
 *
 * @param sources - The files to check, each with its path relative to the project root.
 * @returns The findings, frozen, in file order and source order within a file.
 * @throws A plain `Error` when a file's decorators contradict their documented
 * signature, the same failure `aponia build` raises for that file.
 */
export function analyzeSafetySources(sources: readonly SafetySource[]): readonly SafetyIssue[] {
  const project = new Project({ useInMemoryFileSystem: true });
  const validationModels = collectValidationModelsForSources(sources);
  const issues: SafetyIssue[] = [];
  for (const { file, source } of sources) {
    issues.push(...analyzeSafetyFileInProject(project, file, source, validationModels));
  }
  return Object.freeze(issues);
}

/**
 * The `@Validation()` model names one source declares, or empty when the file
 * declares none. A file whose module analysis cannot be read contributes no
 * models rather than failing the whole check: the analysis rejects
 * `@Injectable({ ... })` arguments, which are legal framework code (a
 * request-scoped provider declares its scope that way), so a throw here only
 * means models in that file cannot be proven, not that the project is unsafe.
 * The E104 model-name path degrades for that file; the body schema-slot path
 * still applies.
 */
export function collectValidationModels(source: string, file: string): ReadonlySet<string> {
  try {
    const models = new Set<string>();
    for (const model of analyzeModuleDescriptors(source, file).validationModels) {
      if (model.className !== "") {
        models.add(model.className);
      }
    }
    return models;
  } catch {
    return new Set();
  }
}

/** The `@Validation()` model names every source declares, as one union set. */
export function collectValidationModelsForSources(
  sources: readonly SafetySource[],
): ReadonlySet<string> {
  const models = new Set<string>();
  for (const { file, source } of sources) {
    for (const model of collectValidationModels(source, file)) {
      models.add(model);
    }
  }
  return models;
}

/**
 * Runs the per-file rules over one source inside a shared in-memory project,
 * creating the source file on first sight and replacing its text on later
 * calls, so a watch mode can re-analyze a changed file without rebuilding the
 * project. The project is the caller's: the compiler engine owns one per
 * project root and passes it here on every check.
 */
export function analyzeSafetyFileInProject(
  project: Project,
  file: string,
  source: string,
  validationModels: ReadonlySet<string>,
): readonly SafetyIssue[] {
  const existing = project.getSourceFile(file);
  let sourceFile: SourceFile;
  if (existing === undefined) {
    sourceFile = project.createSourceFile(file, source);
  } else {
    // `replaceWithText` returns a generic node, so the file is re-read from
    // the project: the returned node is the new source file.
    existing.replaceWithText(source);
    sourceFile = project.getSourceFileOrThrow(file);
  }
  const lines = source.split("\n");
  return analyzeSafetyFile(sourceFile, file, source, lines, validationModels);
}

/** Runs every rule over one file. */
function analyzeSafetyFile(
  sourceFile: SourceFile,
  file: string,
  source: string,
  lines: readonly string[],
  validationModels: ReadonlySet<string>,
): readonly SafetyIssue[] {
  const issues: SafetyIssue[] = [];
  const bindings = collectAponiaBindings(sourceFile);
  const usesScoped = importsLifetimesName(sourceFile, "Scoped", "LifetimeScope");
  const usesOwned = importsLifetimesName(sourceFile, "Owned");

  issues.push(
    ...checkUnvalidatedBodies(sourceFile, file, source, lines, bindings, validationModels),
  );
  for (const declaration of sourceFile.getClasses()) {
    if (!isCheckedClass(declaration, bindings)) {
      continue;
    }
    if (isRequestScoped(declaration, bindings)) {
      continue;
    }
    issues.push(...checkRequestValueStored(declaration, file, lines, usesScoped));
    issues.push(...checkMutableSharedState(declaration, file, lines));
  }
  issues.push(...checkTransactionEscapes(sourceFile, file, lines));
  issues.push(...checkOwnedConsumption(sourceFile, file, lines, usesOwned));
  return Object.freeze(issues);
}

/**
 * APO-E101: a request-scoped value stored in a long-lived class's field.
 *
 * A class is long-lived unless it declares `Scope.REQUEST`: a singleton holds
 * its fields for the application's lifetime, and a transient instance is held
 * for as long as its consumer keeps it, so both outlive the request a stored
 * value came from. A request-scoped instance dies with its request, so its
 * fields are safe.
 *
 * A request-scoped value is the result of `.current()` on a `this.*` receiver
 * — `RequestContextService.current()` — or of `.get()` on one when the file
 * uses `Scoped`/`LifetimeScope` from `@aponiajs/lifetimes`. The value is
 * tracked through one method's locals: a local assigned from such a call, or
 * from another tracked local, is tracked too, so `const user = ctx.current()`
 * followed by `this.lastUser = user` is caught. A value read through
 * `RequestContextService.scoped()` is not flagged: the callback runs inside
 * the request, and what it returns is the application's decision.
 */
function checkRequestValueStored(
  declaration: ClassDeclaration,
  file: string,
  lines: readonly string[],
  allowGet: boolean,
): readonly SafetyIssue[] {
  const issues: SafetyIssue[] = [];
  const className = declaration.getName() ?? "<anonymous>";
  for (const method of [...declaration.getConstructors(), ...declaration.getMethods()]) {
    const body = method.getBody();
    if (body === undefined) {
      continue;
    }
    const tainted = new Set<string>();
    const reported = new Set<string>();
    for (const node of body.getDescendants()) {
      if (Node.isVariableDeclaration(node)) {
        const initializer = node.getInitializer();
        const nameNode = node.getNameNode();
        if (
          initializer !== undefined &&
          Node.isIdentifier(nameNode) &&
          derivesFromTainted(initializer, tainted, allowGet)
        ) {
          tainted.add(nameNode.getText());
        }
        continue;
      }
      if (!Node.isBinaryExpression(node)) {
        continue;
      }
      if (!isAssignmentOperator(node.getOperatorToken().getKind())) {
        continue;
      }
      const left = node.getLeft();
      const right = node.getRight();
      if (Node.isIdentifier(left)) {
        if (derivesFromTainted(right, tainted, allowGet)) {
          tainted.add(left.getText());
        }
        continue;
      }
      if (!Node.isPropertyAccessExpression(left)) {
        continue;
      }
      if (left.getExpression().getText() !== "this") {
        continue;
      }
      const field = left.getName();
      if (reported.has(field)) {
        continue;
      }
      if (!derivesFromTainted(right, tainted, allowGet)) {
        continue;
      }
      reported.add(field);
      issues.push(
        issueAt(
          node,
          file,
          lines,
          "APO-E101",
          `request-scoped value stored in long-lived field "${field}" of "${className}"`,
          `read the value through RequestContextService.scoped() on every use instead of storing it in "${field}".`,
        ),
      );
    }
  }
  return issues.length === 0 ? noIssues : Object.freeze(issues);
}

/**
 * APO-E102: mutable shared state in a long-lived class, without a guard.
 *
 * A field is mutable shared state when a method outside the constructor writes
 * it — an assignment, a compound assignment, or `++`/`--`. The constructor's
 * own assignments are initialization, not mutation, and a field whose type or
 * initializer names `RwCell`, `AsyncRwLock`, or `SharedStateService` is
 * guarded and exempt.
 *
 * Method calls on a field (`.push()`, `.set()`) are not flagged: the check
 * flags replacement of shared state, not mutation through a method the
 * application owns, so an append-only log a queue handler writes stays
 * accepted. That is the rule's documented limit, not a proof the mutation is
 * safe.
 */
function checkMutableSharedState(
  declaration: ClassDeclaration,
  file: string,
  lines: readonly string[],
): readonly SafetyIssue[] {
  const issues: SafetyIssue[] = [];
  const className = declaration.getName() ?? "<anonymous>";
  for (const property of declaration.getProperties()) {
    const field = property.getName();
    if (isGuardedField(property)) {
      continue;
    }
    const written = findFieldWrite(declaration, field);
    if (written === undefined) {
      continue;
    }
    issues.push(
      issueAt(
        written,
        file,
        lines,
        "APO-E102",
        `mutable shared state in long-lived class "${className}": field "${field}" is written outside the constructor`,
        `guard "${field}" with RwCell or SharedStateService from @aponiajs/lifetimes, or move the state into a request-scoped provider.`,
      ),
    );
  }
  return issues.length === 0 ? noIssues : Object.freeze(issues);
}

/** Whether a field is guarded by a borrow-checked or shared-state holder. */
function isGuardedField(property: ReturnType<ClassDeclaration["getProperties"]>[number]): boolean {
  const typeText = property.getTypeNode()?.getText() ?? "";
  const initializerText = property.getInitializer()?.getText() ?? "";
  return (
    typeText.includes("RwCell") ||
    typeText.includes("AsyncRwLock") ||
    typeText.includes("SharedStateService") ||
    initializerText.includes("new RwCell(") ||
    initializerText.includes("new AsyncRwLock(")
  );
}

/**
 * The first write of one field outside the constructor: an assignment or
 * `++`/`--` on `this.<field>` in a method or an arrow-function property.
 * Accessor bodies are not walked: a setter that writes its backing field is
 * the mutation API the class chose, not a hidden write.
 */
function findFieldWrite(declaration: ClassDeclaration, field: string): Node | undefined {
  const functionProperties = declaration
    .getProperties()
    .map((property) => property.getInitializer())
    .filter(
      (initializer): initializer is ArrowFunction | FunctionExpression =>
        initializer !== undefined &&
        (Node.isArrowFunction(initializer) || Node.isFunctionExpression(initializer)),
    );
  const bodies: readonly Node[] = [
    ...declaration.getMethods().map((method) => method.getBody()),
    ...functionProperties.map((initializer) => initializer.getBody()),
  ].filter((body): body is NonNullable<typeof body> => body !== undefined);
  for (const body of bodies) {
    for (const node of body.getDescendants()) {
      if (isFieldWrite(node, field)) {
        return node;
      }
    }
  }
  return undefined;
}

/** Whether a node writes `this.<field>`: an assignment to it, or `++`/`--` on it. */
function isFieldWrite(node: Node, field: string): boolean {
  if (Node.isBinaryExpression(node)) {
    if (!isAssignmentOperator(node.getOperatorToken().getKind())) {
      return false;
    }
    const left = node.getLeft();
    return (
      Node.isPropertyAccessExpression(left) &&
      left.getExpression().getText() === "this" &&
      left.getName() === field
    );
  }
  if (Node.isPrefixUnaryExpression(node) || Node.isPostfixUnaryExpression(node)) {
    const operator = node.getOperatorToken();
    if (operator !== SyntaxKind.PlusPlusToken && operator !== SyntaxKind.MinusMinusToken) {
      return false;
    }
    const operand = node.getOperand();
    return (
      Node.isPropertyAccessExpression(operand) &&
      operand.getExpression().getText() === "this" &&
      operand.getName() === field
    );
  }
  return false;
}

/**
 * APO-E103: a transaction handle escaping its callback.
 *
 * The handle a `transaction()` callback receives is bound to that
 * transaction: storing it in a field, assigning it to a variable declared
 * outside the callback, or returning it lets later code use a transaction
 * that already committed or rolled back. Passing the handle to a call inside
 * the callback is the normal use and is not flagged.
 *
 * The handle is tracked through the callback's locals: a local assigned from
 * the handle, or from another tracked local, is tracked too, so
 * `const t = tx; this.tx = t;` is caught. A concise-body callback is an
 * implicit return, so one whose body exposes the handle is flagged.
 */
function checkTransactionEscapes(
  sourceFile: SourceFile,
  file: string,
  lines: readonly string[],
): readonly SafetyIssue[] {
  const issues: SafetyIssue[] = [];
  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== "transaction") {
      continue;
    }
    const [callback] = call.getArguments();
    if (
      callback === undefined ||
      (!Node.isArrowFunction(callback) && !Node.isFunctionExpression(callback))
    ) {
      continue;
    }
    const [handleParam] = callback.getParameters();
    const handleName = handleParam?.getNameNode()?.getText();
    if (handleName === undefined) {
      continue;
    }
    const body = callback.getBody();
    if (!Node.isBlock(body)) {
      if (exposesValue(body, new Set([handleName]))) {
        issues.push(
          issueAt(
            body,
            file,
            lines,
            "APO-E103",
            `transaction handle "${handleName}" escapes its callback`,
            `use "${handleName}" only inside the transaction callback; do not store it, assign it outside, or return it.`,
          ),
        );
      }
      continue;
    }
    const declared = new Set<string>();
    for (const parameter of callback.getParameters()) {
      const name = parameter.getNameNode()?.getText();
      if (name !== undefined) {
        declared.add(name);
      }
    }
    for (const declaration of body.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
      const nameNode = declaration.getNameNode();
      if (Node.isIdentifier(nameNode)) {
        declared.add(nameNode.getText());
      }
    }
    const exposed = new Set<string>([handleName]);
    for (const node of body.getDescendants()) {
      if (Node.isVariableDeclaration(node)) {
        const initializer = node.getInitializer();
        const nameNode = node.getNameNode();
        if (
          initializer !== undefined &&
          Node.isIdentifier(nameNode) &&
          exposesValue(initializer, exposed)
        ) {
          exposed.add(nameNode.getText());
        }
        continue;
      }
      if (Node.isReturnStatement(node)) {
        const returned = node.getExpression();
        if (returned !== undefined && exposesValue(returned, exposed)) {
          issues.push(
            issueAt(
              node,
              file,
              lines,
              "APO-E103",
              `transaction handle "${handleName}" escapes its callback`,
              `use "${handleName}" only inside the transaction callback; do not store it, assign it outside, or return it.`,
            ),
          );
        }
        continue;
      }
      if (!Node.isBinaryExpression(node)) {
        continue;
      }
      if (node.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) {
        continue;
      }
      const left = node.getLeft();
      const right = node.getRight();
      if (!exposesValue(right, exposed)) {
        continue;
      }
      if (Node.isPropertyAccessExpression(left) && left.getExpression().getText() === "this") {
        issues.push(
          issueAt(
            node,
            file,
            lines,
            "APO-E103",
            `transaction handle "${handleName}" escapes its callback`,
            `use "${handleName}" only inside the transaction callback; do not store it, assign it outside, or return it.`,
          ),
        );
        continue;
      }
      if (Node.isIdentifier(left) && !declared.has(left.getText())) {
        issues.push(
          issueAt(
            node,
            file,
            lines,
            "APO-E103",
            `transaction handle "${handleName}" escapes its callback`,
            `use "${handleName}" only inside the transaction callback; do not store it, assign it outside, or return it.`,
          ),
        );
      }
    }
  }
  return issues.length === 0 ? noIssues : Object.freeze(issues);
}

/**
 * APO-E104: a route that reads `@Body()` without validation.
 *
 * A body is validated when the route decorator declares a `body` schema slot,
 * or when the body parameter's type names a `@Validation()` model class from
 * anywhere in the checked project. A body slot the analysis cannot read still
 * counts: the check flags the absence of validation, not validation it cannot
 * reproduce. A body parameter whose type is not a plain model name — a union,
 * an array, a qualified name — cannot be proven validated and is flagged.
 */
function checkUnvalidatedBodies(
  sourceFile: SourceFile,
  file: string,
  source: string,
  lines: readonly string[],
  bindings: AponiaBindings,
  validationModels: ReadonlySet<string>,
): readonly SafetyIssue[] {
  const issues: SafetyIssue[] = [];
  for (const controller of analyzeControllerRoutes(source, file)) {
    for (const route of controller.routes) {
      const bodyParameters = route.parameters.filter((parameter) => parameter.kind === "body");
      if (bodyParameters.length === 0) {
        continue;
      }
      if (route.schema?.slots.some((slot) => slot.slot === "body") === true) {
        continue;
      }
      const method = findControllerMethod(sourceFile, controller.className, route.methodName);
      let validated = false;
      for (const parameter of bodyParameters) {
        const typeName = bodyParameterTypeName(method, parameter.index);
        if (typeName !== undefined && validationModels.has(typeName)) {
          validated = true;
          break;
        }
      }
      if (validated) {
        continue;
      }
      const [firstBody] = bodyParameters;
      const decorator = findBodyDecorator(method, firstBody?.index ?? 0, bindings);
      const path = joinRoutePath(controller.path, route.path);
      // The route method is the HTTP verb ("POST"); the decorator that
      // declares it is the capitalized name ("@Post").
      const decoratorName = route.method.charAt(0) + route.method.slice(1).toLowerCase();
      issues.push(
        issueAt(
          decorator ?? method ?? sourceFile,
          file,
          lines,
          "APO-E104",
          `route "${route.method} ${path}" reads @Body() without validation`,
          `declare the body schema on the route (@${decoratorName}({ body: <Model> })) or type the parameter with a @Validation() model class.`,
        ),
      );
    }
  }
  return issues.length === 0 ? noIssues : Object.freeze(issues);
}

/** Finds one controller class's method by name, or `undefined` when the class or method is absent. */
function findControllerMethod(
  sourceFile: SourceFile,
  className: string,
  methodName: string,
): MethodDeclaration | undefined {
  for (const declaration of sourceFile.getClasses()) {
    if (declaration.getName() !== className) {
      continue;
    }
    for (const method of declaration.getMethods()) {
      if (method.getName() === methodName) {
        return method;
      }
    }
  }
  return undefined;
}

/** The plain type name of one handler parameter, or `undefined` when it has none or is not a plain name. */
function bodyParameterTypeName(
  method: MethodDeclaration | undefined,
  index: number,
): string | undefined {
  const parameter = method?.getParameters()[index];
  const typeNode = parameter?.getTypeNode();
  if (typeNode === undefined) {
    return undefined;
  }
  if (Node.isIdentifier(typeNode)) {
    return typeNode.getText();
  }
  // A type in a type position is a type reference, not a bare identifier:
  // `body: CreateUser` reads as a `TypeReferenceNode` whose type name is the
  // identifier. A qualified name (`models.CreateUser`), a union, or an array
  // has no plain identifier type name and cannot be proven validated.
  if (Node.isTypeReference(typeNode)) {
    const typeName = typeNode.getTypeName();
    return Node.isIdentifier(typeName) ? typeName.getText() : undefined;
  }
  return undefined;
}

/** The `@Body()` decorator on one handler parameter, or `undefined` when it cannot be found. */
function findBodyDecorator(
  method: MethodDeclaration | undefined,
  index: number,
  bindings: AponiaBindings,
): Decorator | undefined {
  const parameter = method?.getParameters()[index];
  if (parameter === undefined) {
    return undefined;
  }
  for (const decorator of parameter.getDecorators()) {
    const use = readDecoratorUse(decorator, bindings);
    if (use?.name === "Body") {
      return decorator;
    }
  }
  return undefined;
}

/** Joins a controller path and a route path the way the runtime mounts them. */
function joinRoutePath(controllerPath: string, routePath: string): string {
  if (controllerPath === "") {
    return routePath === "" ? "/" : `/${routePath.replace(/^\//, "")}`;
  }
  if (routePath === "") {
    return controllerPath.startsWith("/") ? controllerPath : `/${controllerPath}`;
  }
  const left = controllerPath.endsWith("/") ? controllerPath.slice(0, -1) : controllerPath;
  const right = routePath.startsWith("/") ? routePath : `/${routePath}`;
  const joined = `${left}${right}`;
  return joined.startsWith("/") ? joined : `/${joined}`;
}

/**
 * APO-E105: an `Owned` value that is never consumed or closed.
 *
 * An `Owned` opened with `new Owned(...)` must be consumed with
 * `.consume()`, closed with `.dispose()`, or declared with `using` /
 * `await using`, which disposes it at the end of its scope. `peek()` does
 * not count: it inspects without consuming. Returning the value or passing
 * it as an argument transfers the obligation to its new owner and is not
 * flagged. Only local variables are checked: an `Owned` held in a field is
 * the class's lifetime discipline, not a local's.
 */
function checkOwnedConsumption(
  sourceFile: SourceFile,
  file: string,
  lines: readonly string[],
  usesOwned: boolean,
): readonly SafetyIssue[] {
  if (!usesOwned) {
    return noIssues;
  }
  const issues: SafetyIssue[] = [];
  for (const declaration of sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const initializer = declaration.getInitializer();
    if (initializer === undefined || !Node.isNewExpression(initializer)) {
      continue;
    }
    const callee = initializer.getExpression();
    const isOwned =
      (Node.isIdentifier(callee) && callee.getText() === "Owned") ||
      (Node.isPropertyAccessExpression(callee) && callee.getName() === "Owned");
    if (!isOwned) {
      continue;
    }
    const nameNode = declaration.getNameNode();
    if (!Node.isIdentifier(nameNode)) {
      continue;
    }
    const name = nameNode.getText();
    const list = declaration.getParent();
    if (Node.isVariableDeclarationList(list) && /^(await\s+)?using\s/.test(list.getText())) {
      continue;
    }
    const scope = enclosingFunctionScope(declaration) ?? sourceFile;
    if (isOwnedSettled(scope, name)) {
      continue;
    }
    issues.push(
      issueAt(
        declaration,
        file,
        lines,
        "APO-E105",
        `owned value "${name}" is never consumed or closed`,
        `declare it with using (using ${name} = new Owned(...)) or call ${name}.consume() / ${name}.dispose() before it goes out of scope.`,
      ),
    );
  }
  return issues.length === 0 ? noIssues : Object.freeze(issues);
}

/** The function-like ancestor a node lives in, or `undefined` at the top level. */
function enclosingFunctionScope(node: Node): Node | undefined {
  let current: Node | undefined = node.getParent();
  while (current !== undefined) {
    if (
      Node.isMethodDeclaration(current) ||
      Node.isConstructorDeclaration(current) ||
      Node.isFunctionDeclaration(current) ||
      Node.isArrowFunction(current) ||
      Node.isFunctionExpression(current) ||
      Node.isGetAccessorDeclaration(current) ||
      Node.isSetAccessorDeclaration(current)
    ) {
      return current;
    }
    current = current.getParent();
  }
  return undefined;
}

/**
 * Whether an `Owned` local is settled inside its scope: consumed or disposed,
 * or returned or passed on so its new owner settles it.
 */
function isOwnedSettled(scope: Node, name: string): boolean {
  for (const call of scope.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (
      Node.isPropertyAccessExpression(callee) &&
      callee.getExpression().getText() === name &&
      (callee.getName() === "consume" || callee.getName() === "dispose")
    ) {
      return true;
    }
    for (const argument of call.getArguments()) {
      if (exposesValue(argument, new Set([name]))) {
        return true;
      }
    }
  }
  for (const created of scope.getDescendantsOfKind(SyntaxKind.NewExpression)) {
    for (const argument of created.getArguments()) {
      if (exposesValue(argument, new Set([name]))) {
        return true;
      }
    }
  }
  for (const returned of scope.getDescendantsOfKind(SyntaxKind.ReturnStatement)) {
    const expression = returned.getExpression();
    if (expression !== undefined && exposesValue(expression, new Set([name]))) {
      return true;
    }
  }
  return false;
}

// --- Recognition helpers ---

/** Reads the decorator names a file imports from `@aponiajs/common`. */
function collectAponiaBindings(sourceFile: SourceFile): AponiaBindings {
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

/** Whether a file imports one of the named values from `@aponiajs/lifetimes`. */
function importsLifetimesName(sourceFile: SourceFile, ...names: readonly string[]): boolean {
  for (const declaration of sourceFile.getImportDeclarations()) {
    if (declaration.getModuleSpecifierValue() !== lifetimesModuleSpecifier) {
      continue;
    }
    for (const namedImport of declaration.getNamedImports()) {
      if (names.includes(namedImport.getName())) {
        return true;
      }
    }
    const namespaceImport = declaration.getNamespaceImport();
    if (namespaceImport) {
      return true;
    }
  }
  return false;
}

/** Reads one decorator invocation against the file's `@aponiajs/common` bindings. */
function readDecoratorUse(
  decorator: Decorator,
  bindings: AponiaBindings,
): DecoratorUse | undefined {
  const call = decorator.getCallExpression();
  if (!call) {
    return undefined;
  }
  const expression = call.getExpression();
  if (Node.isIdentifier(expression)) {
    const name = bindings.imports.get(expression.getText());
    return name === undefined ? undefined : { name, arguments: call.getArguments() };
  }
  if (Node.isPropertyAccessExpression(expression)) {
    const target = expression.getExpression();
    if (Node.isIdentifier(target) && bindings.namespaces.has(target.getText())) {
      return { name: expression.getName(), arguments: call.getArguments() };
    }
  }
  return undefined;
}

/** Whether a class is one the rules check: `@Injectable()` or `@Controller()` from `@aponiajs/common`. */
function isCheckedClass(declaration: ClassDeclaration, bindings: AponiaBindings): boolean {
  return declaration.getDecorators().some((decorator) => {
    const use = readDecoratorUse(decorator, bindings);
    return use !== undefined && (use.name === "Injectable" || use.name === "Controller");
  });
}

/** Whether a class declares request scope through `@Injectable({ scope: Scope.REQUEST })`. */
function isRequestScoped(declaration: ClassDeclaration, bindings: AponiaBindings): boolean {
  for (const decorator of declaration.getDecorators()) {
    const use = readDecoratorUse(decorator, bindings);
    if (use?.name !== "Injectable") {
      continue;
    }
    const [options] = use.arguments;
    if (options === undefined) {
      continue;
    }
    const text = options.getText();
    if (/\bscope\s*:\s*Scope\.REQUEST\b/.test(text) || /\bscope\s*:\s*2\b/.test(text)) {
      return true;
    }
  }
  return false;
}

// --- Value-tracking helpers ---

/** Whether an operator token is an assignment (`=`, `+=`, `++` excluded: those are unary). */
function isAssignmentOperator(kind: SyntaxKind): boolean {
  return kind >= SyntaxKind.FirstAssignment && kind <= SyntaxKind.LastAssignment;
}

/** A call that reads a value bound to a request or a scope: `.current()` or, with `allowGet`, `.get()` on a `this.*` receiver. */
function isEscapingCall(node: Node, allowGet: boolean): boolean {
  if (!Node.isCallExpression(node)) {
    return false;
  }
  const callee = node.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) {
    return false;
  }
  const name = callee.getName();
  if (name !== "current" && !(allowGet && name === "get")) {
    return false;
  }
  return callee.getExpression().getText().startsWith("this.");
}

/** Whether a node, or anything inside it, is an escaping call. */
function containsEscapingCall(node: Node, allowGet: boolean): boolean {
  if (isEscapingCall(node, allowGet)) {
    return true;
  }
  return node
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .some((call) => isEscapingCall(call, allowGet));
}

/** Whether an identifier is read as a value, rather than named as a property, a declaration, or a type. */
function isValueReference(identifier: Identifier): boolean {
  const parent = identifier.getParent();
  if (parent === undefined) {
    return true;
  }
  if (Node.isPropertyAccessExpression(parent)) {
    return parent.getNameNode() !== identifier;
  }
  if (Node.isPropertyAssignment(parent)) {
    return parent.getNameNode() !== identifier;
  }
  if (Node.isVariableDeclaration(parent) || Node.isParameterDeclaration(parent)) {
    return parent.getNameNode() !== identifier;
  }
  if (
    Node.isPropertyDeclaration(parent) ||
    Node.isMethodDeclaration(parent) ||
    Node.isFunctionDeclaration(parent) ||
    Node.isClassDeclaration(parent) ||
    Node.isEnumDeclaration(parent) ||
    Node.isInterfaceDeclaration(parent) ||
    Node.isTypeAliasDeclaration(parent)
  ) {
    return false;
  }
  return true;
}

/**
 * Whether an expression derives from a tracked value: it contains an escaping
 * call, or it reads a tracked name as a value. A property name, a declaration
 * name, or a type name that happens to share a tracked name does not count.
 */
function derivesFromTainted(node: Node, tainted: ReadonlySet<string>, allowGet: boolean): boolean {
  if (Node.isIdentifier(node) && tainted.has(node.getText())) {
    return true;
  }
  if (containsEscapingCall(node, allowGet)) {
    return true;
  }
  return node
    .getDescendantsOfKind(SyntaxKind.Identifier)
    .some((identifier) => isValueReference(identifier) && tainted.has(identifier.getText()));
}

/**
 * Whether an expression exposes one of the named values itself: it is the
 * value, or a container — an object, an array, a conditional — holding it.
 * A call on the value, or a property of it, does not expose it: the result
 * is new data, not the value.
 */
function exposesValue(node: Node, names: ReadonlySet<string>): boolean {
  if (Node.isIdentifier(node)) {
    return names.has(node.getText());
  }
  if (Node.isObjectLiteralExpression(node)) {
    return node.getProperties().some((property) => exposesValue(property, names));
  }
  if (Node.isArrayLiteralExpression(node)) {
    return node.getElements().some((element) => exposesValue(element, names));
  }
  if (Node.isPropertyAssignment(node)) {
    const initializer = node.getInitializer();
    return initializer !== undefined && exposesValue(initializer, names);
  }
  if (Node.isShorthandPropertyAssignment(node)) {
    return names.has(node.getName());
  }
  if (Node.isSpreadAssignment(node) || Node.isSpreadElement(node)) {
    return exposesValue(node.getExpression(), names);
  }
  if (Node.isConditionalExpression(node)) {
    return exposesValue(node.getWhenTrue(), names) || exposesValue(node.getWhenFalse(), names);
  }
  if (Node.isBinaryExpression(node)) {
    return exposesValue(node.getLeft(), names) || exposesValue(node.getRight(), names);
  }
  if (
    Node.isParenthesizedExpression(node) ||
    Node.isAwaitExpression(node) ||
    Node.isAsExpression(node) ||
    Node.isNonNullExpression(node) ||
    Node.isTypeAssertion(node)
  ) {
    return exposesValue(node.getExpression(), names);
  }
  if (Node.isPrefixUnaryExpression(node) || Node.isPostfixUnaryExpression(node)) {
    return exposesValue(node.getOperand(), names);
  }
  return false;
}

/** Builds one finding at a node's position, with the source line and an underline for its first line. */
function issueAt(
  node: Node,
  file: string,
  lines: readonly string[],
  code: SafetyRuleCode,
  title: string,
  help: string,
): SafetyIssue {
  const sourceFile = node.getSourceFile();
  const { line, column } = sourceFile.getLineAndColumnAtPos(node.getStart());
  const snippet = lines[line - 1] ?? "";
  const firstLine = node.getText().split("\n")[0] ?? "";
  const length = Math.max(1, Math.min(firstLine.trimEnd().length, snippet.length - (column - 1)));
  return Object.freeze({
    code,
    title,
    file,
    line,
    column,
    length,
    snippet,
    help,
  });
}
