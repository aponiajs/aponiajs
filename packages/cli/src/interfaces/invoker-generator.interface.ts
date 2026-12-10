import type { DynamicModuleDiPlan } from "@aponiajs/compiler";
import type { DeclinedDescriptor } from "./descriptor-emitter.interface.ts";
import type { DeclinedRouteMapController } from "./route-map.interface.ts";
import type { SchematicChange } from "./schematic.interface.ts";

/** The `aponia build` options: working directory, project, and dry-run flag. */
export interface GenerateInvokersOptions {
  /** Directory to resolve the project from. Defaults to the working directory. */
  readonly cwd?: string;
  /** Report what would be written without writing it. */
  readonly dryRun: boolean;
  /** Select a configured project from `aponia-cli.json`. */
  readonly project?: string;
  /**
   * Whether safety findings fail the build. Defaults to `true`: the build is
   * the strict gate, so `APO-E101`–`APO-E105` refuse it. Pass `false` (the
   * `--no-strict-safety` flag) to build without the gate.
   */
  readonly strictSafety?: boolean;
}

/** What a build reports: its change lines, dry-run state, and declines. */
export interface GenerateInvokersResult {
  /** The change lines `runCli` prints. */
  readonly changes: readonly SchematicChange[];
  /** `true` when nothing was written. */
  readonly dryRun: boolean;
  /**
   * Every module and route this build could not lower into the generated
   * descriptor module, in the order the emitter met them.
   *
   * It is reported rather than fatal: a decline names a declaration that has to
   * change before the next build can generate it, and until it does the
   * declaration keeps booting through the runtime's own path.
   */
  readonly declined: readonly DeclinedDescriptor[];
  /**
   * Every controller this build could not lower into the generated route map,
   * in the order the emitter met them.
   *
   * It is reported rather than fatal, for the same reason as `declined`: the
   * controller keeps answering through the application's own routes, and the
   * map simply cannot name it until its source changes.
   */
  readonly routeMapDeclined: readonly DeclinedRouteMapController[];
  /**
   * The dependency-injection plans for the dynamic module registrations the
   * build recorded, in binding order: each registration read as the providers
   * it contributes and the modules it resolves against. A declined
   * registration has no plan; its decline is already reported in `declined`.
   */
  readonly diPlans: readonly DynamicModuleDiPlan[];
}
