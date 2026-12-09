/**
 * The shared HTTP bootstrap, owned by `@aponiajs/core`.
 *
 * Hono and H3 once carried byte-identical copies of this file; the copy now
 * lives once in core and both platforms import it, so a bootstrap fix lands
 * on both platforms in one change.
 */
export { AponiaHttpApplication, createBootstrapFactory } from "@aponiajs/core";
export type { AponiaHttpApplicationBoot, BootedHttpApplication, ListenerRef } from "@aponiajs/core";
