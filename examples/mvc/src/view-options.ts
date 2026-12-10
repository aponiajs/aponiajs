import type { ViewModuleOptions } from "@aponiajs/view";

/**
 * The view options, resolved by a named factory rather than an inline
 * literal: the template root reads `import.meta`, which resolves against the
 * file that wrote it, so a recorded registration cannot copy the read — but
 * a generated module can import this factory, and the read then runs in the
 * file that wrote it. The root is this directory, where the templates live.
 */
export function createViewOptions(): ViewModuleOptions {
  return {
    defaultEngine: "blade",
    rootDir: new URL("./", import.meta.url).pathname,
  };
}
