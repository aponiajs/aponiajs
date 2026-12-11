import { resolveDistribution, type DistributionTag } from "./distribution-tag.ts";

/**
 * Persistent release branches and the primary distribution tags each one may
 * publish. `tanya` is the alpha/beta development branch, `main` is stable,
 * and `release/rc` carries release candidates. The version still determines
 * the tag; this mapping only rejects a version on the wrong branch.
 */
export const releaseBranchTags = Object.freeze({
  tanya: ["alpha", "beta"],
  main: ["latest"],
  "release/rc": ["rc"],
} as const satisfies Readonly<Record<string, readonly DistributionTag[]>>);

export type ReleaseBranch = keyof typeof releaseBranchTags;

export function assertReleaseBranch(branch: string, version: string): DistributionTag {
  const expectedTags: readonly DistributionTag[] | undefined =
    releaseBranchTags[branch as ReleaseBranch];
  if (!expectedTags) {
    throw new Error(
      `Branch "${branch}" is not a release branch. Use one of: ${Object.keys(releaseBranchTags).join(", ")}.`,
    );
  }

  const resolvedTag = resolveDistribution(version).tag;
  if (!expectedTags.includes(resolvedTag)) {
    throw new Error(
      `Branch "${branch}" publishes ${expectedTags.map((tag) => `"${tag}"`).join(" and ")}, but version ${version} resolves to "${resolvedTag}".`,
    );
  }

  return resolvedTag;
}

export interface ReleaseBranchEntryOptions {
  readonly branch?: string | undefined;
  readonly log?: (message: string) => void;
  readonly manifestPath?: string;
}

/**
 * Verifies the release branch named by the command line or `GITHUB_REF_NAME`
 * against the version in the workspace manifest. The `import.meta.main` shim
 * calls this function, so both the branch and the manifest stay testable
 * without a child process.
 */
export async function verifyReleaseBranchEntry(
  options: ReleaseBranchEntryOptions = {},
): Promise<DistributionTag> {
  const branch = options.branch ?? Bun.argv[2] ?? Bun.env.GITHUB_REF_NAME;
  if (!branch) {
    throw new Error("Pass a release branch or set GITHUB_REF_NAME.");
  }

  const manifest = (await Bun.file(options.manifestPath ?? "package.json").json()) as {
    version: string;
  };
  const tag = assertReleaseBranch(branch, manifest.version);
  const log = options.log ?? console.log;
  log(`Verified release branch "${branch}" for distribution tag "${tag}".`);

  return tag;
}

if (import.meta.main) await verifyReleaseBranchEntry();
