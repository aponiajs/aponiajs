import { isForwardRef } from "./forward-ref.ts";
import type { ModuleImport } from "../interfaces/decorators.interface.ts";
import {
  type ModuleDefinition,
  type ModuleDefinitionWithUnloweredImports,
  type ModuleImportDescriptor,
} from "../interfaces/module.interface.ts";

/**
 * Whether a module import is already the descriptor the container compiles,
 * rather than a class or a dynamic module the boot lowers.
 *
 * A descriptor whose imports still hold a class or a registration counts too:
 * it is data the compiler lowers in place, while a class and a dynamic module
 * both have their decorators read and lowered.
 *
 * Exported because a boot's own record has to name the graph it served, and the
 * answer is this one question: a descriptor is data, while a class and a dynamic
 * module both have their decorators read and lowered.
 *
 * @internal
 */
export function isModuleDefinition(
  moduleImport: unknown,
): moduleImport is ModuleDefinition | ModuleDefinitionWithUnloweredImports {
  return (
    typeof moduleImport === "object" &&
    moduleImport !== null &&
    !isForwardRef(moduleImport) &&
    "controllers" in moduleImport &&
    !("module" in moduleImport)
  );
}

/**
 * Whether a descriptor's whole import tree is already lowered: every import
 * is a descriptor whose own imports are lowered, or a forward reference to
 * one.
 *
 * `isModuleDefinition` alone cannot answer this: a descriptor whose imports
 * still hold a class or a registration is data too, so it passes that check
 * while the graph would still receive it half-lowered. The compiler's
 * pass-through needs this stricter check, so a nested unlowered descriptor
 * is lowered instead of returned as-is.
 *
 * A cycle back to a descriptor already being checked counts as lowered: the
 * graph compiler reports the cycle, so this check must not recurse until the
 * stack gives out.
 *
 * @internal
 */
export function isLoweredModuleDefinition(
  definition: ModuleDefinition | ModuleDefinitionWithUnloweredImports,
): definition is ModuleDefinition {
  const seen = new Set<ModuleDefinition | ModuleDefinitionWithUnloweredImports>();
  const lowered = (candidate: ModuleDefinition | ModuleDefinitionWithUnloweredImports): boolean => {
    if (seen.has(candidate)) {
      return true;
    }
    seen.add(candidate);
    const imports: readonly (ModuleImport | ModuleImportDescriptor)[] = candidate.imports ?? [];
    return imports.every(
      (entry) => isForwardRef(entry) || (isModuleDefinition(entry) && lowered(entry)),
    );
  };
  return lowered(definition);
}
