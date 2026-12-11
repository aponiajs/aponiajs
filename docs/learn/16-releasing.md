# 16 · Releasing

**Use when:** you are a framework contributor preparing a change for publication.

A change to a published AponiaJS package goes through the workspace release checks. This chapter walks framework contributors through choosing a version, verifying the packages, and preparing the pull request. Application authors can finish the learning path with [testing](./15-testing.md).

## Raising the version

The root manifest and every publishable package share one version. CI compares the workspace version with the previous push or the pull request base: it permits an equal version and rejects a lower, invalid, or inconsistent one. Raise the version when the change is a release, choosing the smallest Semantic Versioning increment allowed for the branch you target. Routine work targets `tanya`, the alpha/beta development branch; on the alpha line, run the following command before pushing.

```bash
bun run version:alpha
```

On `X.Y.Z-alpha.N`, the command advances the alpha counter. It updates the manifests, refreshes `bun.lock`, synchronizes version references, and verifies the result. Commit the generated changes with the rest of your work. On the beta line the matching command is `version:beta`; on a stable line, choose `version:patch`, `version:minor`, or `version:major` according to the scope of the change. See the [version bump policy](../operations/releasing.md#required-version-bump).

## Channels

The package version determines which npm distribution tag the release receives. Each persistent release branch accepts the version shapes of its channels: `tanya` carries alpha and beta, `release/rc` carries release candidates, and `main` carries stable. The release workflow checks that the version and branch agree.

| Version                      | npm tag  | Release branch             |
| ---------------------------- | -------- | -------------------------- |
| `X.Y.Z-alpha.N`              | `alpha`  | `tanya`                    |
| `X.Y.Z-beta.N`               | `beta`   | `tanya`                    |
| `X.Y.Z-rc.N`                 | `rc`     | `release/rc`               |
| Stable `X.Y.Z`               | `latest` | `main`                     |
| `X.Y.Z-canary.<stamp>.<sha>` | `canary` | Stamped by CI from `tanya` |

Check the resolved tag with `bun run release:tag`. The command reports the version and its tag. For example, `bun run release:tag 1.0.3-beta.1` prints `1.0.3-beta.1 publishes to "beta".` and lists `next` as an alias. CI rejects unsupported prerelease identifiers. The publish workflow points `next` at the most recently published alpha, beta, or release candidate. Canary versions exist only in CI and have no persistent release branch.

## Branch and pull request

1. Start a dedicated `feature/` or `fix/` branch from the release branch the work targets. The release guide uses `tanya`, the alpha/beta development branch, as the default for routine work.
2. Bump the workspace version for the target channel. Build with `bun run build`, then run `bun run test:generated-app` to verify that the packed CLI can generate and boot an application. Run `bun run release:dry-run` when package contents change.
3. Push the version bump with the change. Open or update a pull request into the same release branch. Use a Conventional Commit title and include the intent, affected areas, and validation results. A public behavior change includes its documentation in the same pull request.
4. After the required `CI / verify` check passes, merge into the matching release branch. The release workflow creates the Git tag and GitHub release. The publish workflow publishes the workspace under the tag derived from the version.

For a promotion, use a dedicated branch from the source channel and target the next channel. Run `bun run version:beta` to promote alpha to beta, `bun run version:rc` to promote beta to a release candidate, or `bun run version:patch` to promote a release candidate to `latest`. Stable promotions to `main` require explicit sign-off.

**Previous** [15 · Testing](./15-testing.md) · **Deep dive:** [Releasing npm packages](../operations/releasing.md)
