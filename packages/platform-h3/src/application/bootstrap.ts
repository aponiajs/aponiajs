/**
 * The shared HTTP bootstrap, owned by `@aponiajs/core`.
 *
 * Hono and H3 once carried byte-identical copies of this file; the copy now
 * lives once in core and every shared-bootstrap platform imports it, so a
 * bootstrap fix lands on every such platform in one change.
 */
export { AponiaHttpApplication, createBootstrapFactory } from "@aponiajs/core";
export type { AponiaHttpApplicationBoot, BootedHttpApplication, ListenerRef } from "@aponiajs/core";
