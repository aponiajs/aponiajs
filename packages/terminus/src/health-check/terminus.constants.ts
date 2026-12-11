import type { Token } from "@aponiajs/common";
import type { TerminusModuleOptions } from "../interfaces/terminus.interface.ts";

/**
 * Token carrying the options a `TerminusModule` registration declared.
 *
 * It is package-internal: applications configure the module through
 * `forRoot()` or `forRootAsync()` rather than injecting this token.
 */
export const TERMINUS_MODULE_OPTIONS: Token<TerminusModuleOptions> =
  Symbol.for("aponia.terminus.options");
