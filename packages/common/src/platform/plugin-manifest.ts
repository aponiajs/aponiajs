import * as semver from "semver";
import { AponiaError } from "../exceptions/aponia-error.ts";
import type { ModuleDefinition } from "../interfaces/module.interface.ts";
import type { PluginMetadata } from "./plugin.interface.ts";
import { frameworkVersion } from "../version.ts";

/**
 * Why one peer of a plugin manifest failed the check.
 *
 * - `missing-peer`: the peer is declared but no installed version could be
 *   resolved for it. Only `@aponiajs/*` peers resolve at boot, so any other
 *   peer name fails this way.
 * - `unsatisfied-range`: an installed version was found, but it does not
 *   satisfy the declared range.
 * - `malformed-range`: the declared range is not a valid semantic version
 *   range.
 * - `malformed-version`: the installed version found is not a valid semantic
 *   version.
 */
export type PluginManifestIssueReason =
  | "missing-peer"
  | "unsatisfied-range"
  | "malformed-range"
  | "malformed-version";

/**
 * One peer of one plugin manifest that failed the check.
 *
 * The message names the plugin, the peer, the required range, and the actual
 * version, so a boot failure states the whole mismatch without the reader
 * opening the plugin's source.
 */
export interface PluginManifestIssue {
  /** The `name` of the plugin whose manifest declares the peer. */
  readonly plugin: string;
  /** The peer package name, as the manifest declares it. */
  readonly peer: string;
  /** The version range the manifest requires, as declared. */
  readonly requiredRange: string;
  /** The installed version found, or `undefined` when none could be resolved. */
  readonly actualVersion: string | undefined;
  /** Which check failed. */
  readonly reason: PluginManifestIssueReason;
  /** One line naming the plugin, peer, required range, and actual version. */
  readonly message: string;
}

/**
 * Resolves the installed version of a peer package at boot.
 *
 * Framework peers — every name under `@aponiajs/` — resolve to the running
 * framework version, because every publishable package shares one synchronized
 * version. Any other peer is unresolvable at boot: the runtime never reads an
 * installed manifest, so a plugin that needs a non-framework peer must check
 * it in its own `forRoot` validation instead of declaring it here.
 *
 * @param peerName - The peer package name to resolve.
 * @returns The installed version, or `undefined` when it cannot be resolved.
 */
export function resolveFrameworkPeerVersion(peerName: string): string | undefined {
  return peerName.startsWith("@aponiajs/") ? frameworkVersion : undefined;
}

/**
 * Checks one plugin manifest against the installed versions.
 *
 * A manifest with no `peerDependencies` passes with no issues. Every declared
 * peer is a hard requirement: a peer the manifest declares is one the plugin
 * needs, so a missing, unsatisfied, or malformed entry is an issue rather
 * than a warning. Ranges follow the `semver` package's grammar (`^`, `~`,
 * `>=`, `>`, `<=`, `<`, `=`, an exact version, `*`, and combinations such as
 * `>=1.0.0 <2.0.0`), with SemVer precedence including prerelease tags.
 *
 * The check is pure: it reads the manifest and the resolver and returns the
 * issues, so a caller decides whether they fail a boot.
 *
 * @param metadata - The plugin manifest to check.
 * @param resolveVersion - The installed version of a peer name, or `undefined`.
 * @returns The frozen issues, empty when the manifest is satisfied.
 */
export function validatePluginManifest(
  metadata: PluginMetadata,
  resolveVersion: (peer: string) => string | undefined,
): readonly PluginManifestIssue[] {
  const peers = metadata.peerDependencies ?? {};
  const issues: PluginManifestIssue[] = [];
  for (const peer of Object.keys(peers).sort()) {
    // A non-string range (a JavaScript caller passing `undefined`, for
    // example) is malformed, not skipped: checkPeer reports it.
    const issue = checkPeer(metadata.name, peer, peers[peer], resolveVersion);
    if (issue !== undefined) {
      issues.push(issue);
    }
  }
  return Object.freeze(issues);
}

/**
 * Refuses a graph whose plugin manifests are not satisfied.
 *
 * Every module carrying `pluginMetadata` is checked, in graph order, and all
 * issues are reported in one failure rather than one boot per issue. A graph
 * with no manifest, or with every manifest satisfied, passes silently.
 *
 * @param modules - The compiled graph's modules, in graph order.
 * @param resolveVersion - The installed version of a peer name, or `undefined`.
 *   Defaults to the framework peer resolver.
 * @throws An `AponiaError` with `INVALID_CONFIGURATION` naming every issue.
 */
export function assertPluginManifests(
  modules: readonly ModuleDefinition[],
  resolveVersion: (peer: string) => string | undefined = resolveFrameworkPeerVersion,
): void {
  const issues: PluginManifestIssue[] = [];
  for (const module of modules) {
    if (module.pluginMetadata === undefined) {
      continue;
    }
    issues.push(...validatePluginManifest(module.pluginMetadata, resolveVersion));
  }
  if (issues.length === 0) {
    return;
  }
  throw new AponiaError(
    "INVALID_CONFIGURATION",
    `Plugin manifest check failed:\n${issues.map((issue) => `- ${issue.message}`).join("\n")}`,
    { issues: Object.freeze(issues) },
  );
}

function checkPeer(
  plugin: string,
  peer: string,
  requiredRange: string,
  resolveVersion: (peer: string) => string | undefined,
): PluginManifestIssue | undefined {
  if (typeof requiredRange !== "string" || requiredRange.trim() === "") {
    return issue(
      plugin,
      peer,
      requiredRange,
      undefined,
      "malformed-range",
      `Plugin "${plugin}" declares peer "${peer}" with range ${JSON.stringify(requiredRange)}, which is not a valid semantic version range.`,
    );
  }
  if (semver.validRange(requiredRange) === null) {
    return issue(
      plugin,
      peer,
      requiredRange,
      undefined,
      "malformed-range",
      `Plugin "${plugin}" declares peer "${peer}" with range "${requiredRange}", which is not a valid semantic version range.`,
    );
  }
  const actualVersion = resolveVersion(peer);
  if (actualVersion === undefined) {
    return issue(
      plugin,
      peer,
      requiredRange,
      undefined,
      "missing-peer",
      `Plugin "${plugin}" requires peer "${peer}" ${requiredRange}, but no installed version could be resolved for it. Only @aponiajs/* peers resolve at boot, to the running framework version.`,
    );
  }
  if (semver.valid(actualVersion) === null) {
    return issue(
      plugin,
      peer,
      requiredRange,
      actualVersion,
      "malformed-version",
      `Plugin "${plugin}" requires peer "${peer}" ${requiredRange}, but the installed version "${actualVersion}" is not a valid semantic version.`,
    );
  }
  if (!semver.satisfies(actualVersion, requiredRange)) {
    return issue(
      plugin,
      peer,
      requiredRange,
      actualVersion,
      "unsatisfied-range",
      `Plugin "${plugin}" requires peer "${peer}" ${requiredRange}, but the installed version is ${actualVersion}.`,
    );
  }
  return undefined;
}

function issue(
  plugin: string,
  peer: string,
  requiredRange: string,
  actualVersion: string | undefined,
  reason: PluginManifestIssueReason,
  message: string,
): PluginManifestIssue {
  return Object.freeze({
    plugin,
    peer,
    requiredRange,
    actualVersion,
    reason,
    message,
  });
}
