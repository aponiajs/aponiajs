/**
 * The D-14 script rename, as a text rewrite over a `package.json`.
 *
 * `version:promote` was removed in v2; promoting a release candidate to
 * `latest` is `version:patch`. The rewrite replaces the script key, so a
 * manifest that never named the script is unchanged.
 */
export interface VersionPromoteRewrite {
  readonly source: string;
  readonly changed: boolean;
}

/** Rewrites `"version:promote"` to `"version:patch"` in a manifest. */
export function rewriteVersionPromote(source: string): VersionPromoteRewrite {
  if (!source.includes('"version:promote"')) {
    return { source, changed: false };
  }
  return { source: source.replaceAll('"version:promote"', '"version:patch"'), changed: true };
}
