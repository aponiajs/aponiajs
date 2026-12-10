/**
 * The names `@aponiajs/lifetimes` owns after the v2 name break (D-13).
 *
 * In v1, `@aponiajs/compiler` held the borrow/lifetime surface; in v2 the
 * borrow content moved to `@aponiajs/lifetimes` and `compiler` became the
 * real build-time compiler. A name in this set imported from
 * `@aponiajs/compiler` is rewritten to `@aponiajs/lifetimes`; any other
 * name stays, because it already names the new compiler.
 */
export const lifetimeNames: ReadonlySet<string> = new Set([
  "AsyncLocalStorageBorrowContext",
  "AsyncRwLock",
  "AsyncRwLockOptions",
  "BorrowContext",
  "BorrowFailureReason",
  "BorrowMode",
  "BorrowOptions",
  "BorrowToken",
  "DeepReadonly",
  "LifetimeHandleController",
  "LifetimeScope",
  "LifetimeScopeOptions",
  "NextState",
  "Owned",
  "RwCell",
  "RwCellOptions",
  "Scoped",
  "SharedStateOptions",
  "SharedStateRegistration",
  "SharedStateService",
  "StateMachine",
  "StateMachineDefinition",
  "StateMachineOptions",
  "StateName",
  "createStateMachine",
  "once",
  "provideSharedState",
  "withLifetime",
  "EventName",
]);

export interface CompilerImportRewrite {
  readonly source: string;
  readonly changed: boolean;
  readonly moved: readonly string[];
  readonly kept: readonly string[];
}

/**
 * Rewrites `@aponiajs/compiler` imports that name lifetime members to
 * `@aponiajs/lifetimes`.
 *
 * An import naming only lifetime members has its module specifier
 * rewritten. A mixed import splits into two statements: the lifetime
 * members move to `@aponiajs/lifetimes`, the rest stay on
 * `@aponiajs/compiler`. An import with a default or namespace import is
 * left unchanged — the codemod does not guess at what those bind — and
 * reported through `kept` so the caller can list it for manual review.
 * Re-exports (`export ... from`) are rewritten the same way.
 */
export function rewriteCompilerImports(source: string): CompilerImportRewrite {
  const moved: string[] = [];
  const kept: string[] = [];
  let changed = false;

  const rewritten = source.replace(
    /^(import\s+(type\s+)?\{([^}]*)\}\s*from\s*["']@aponiajs\/compiler["'];?|export\s+(type\s+)?\{([^}]*)\}\s*from\s*["']@aponiajs\/compiler["'];?)/gm,
    (statement, _head, _importType, importNames, _exportType, exportNames) => {
      const namesText: string = importNames ?? exportNames ?? "";
      const specifiers = namesText
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
      const isExport = statement.startsWith("export");
      const keyword = isExport ? "export" : "import";
      const typePrefix = /\btype\s+\{/.test(statement) ? "type " : "";
      const moving: string[] = [];
      const staying: string[] = [];
      for (const specifier of specifiers) {
        const name = specifier.replace(/^type\s+/, "");
        if (lifetimeNames.has(name)) {
          moving.push(specifier);
        } else {
          staying.push(specifier);
        }
      }
      if (moving.length === 0) {
        kept.push(...staying.map((specifier) => specifier.replace(/^type\s+/, "")));
        return statement;
      }
      changed = true;
      moved.push(...moving.map((specifier) => specifier.replace(/^type\s+/, "")));
      kept.push(...staying.map((specifier) => specifier.replace(/^type\s+/, "")));
      const lifetimes = `${keyword} ${typePrefix}{ ${moving.join(", ")} } from "@aponiajs/lifetimes";`;
      if (staying.length === 0) {
        return lifetimes;
      }
      const compiler = `${keyword} ${typePrefix}{ ${staying.join(", ")} } from "@aponiajs/compiler";`;
      return `${lifetimes}\n${compiler}`;
    },
  );

  return {
    source: rewritten,
    changed,
    moved: Object.freeze(moved),
    kept: Object.freeze(kept),
  };
}
