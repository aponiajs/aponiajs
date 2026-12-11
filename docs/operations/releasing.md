# Releasing npm Packages

AponiaJS publishes its framework packages as one release with a synchronized workspace version. Use this guide to choose a channel, prepare a version bump, and verify the GitHub release and npm publication. The workspace follows [Semantic Versioning 2.0.0](https://semver.org) and uses [bumpp](https://github.com/antfu/bumpp) to update versions.

## Version Policy

`1.0.0` declared the first stable public API. Alpha, beta, and release candidate channels let consumers try a new version before it reaches `latest`. Obtain explicit sign-off for any stable release. Installing a package without an explicit tag selects `latest`.

| Conventional Commit                                      | Release increment |
| -------------------------------------------------------- | ----------------- |
| `fix:`                                                   | Patch             |
| `feat:`                                                  | Minor             |
| `!` after the commit type or a `BREAKING CHANGE:` footer | Major             |

Use the same version in the workspace manifests and the GitHub release. Git tags add the conventional `v` prefix. For example, package version `0.2.1` uses Git tag `v0.2.1`.

## Distribution Tags

An npm distribution tag selects the version a consumer installs. The version determines its primary tag. The release scripts share one mapping and the workflow rejects requests outside that mapping. [Tag resolution](../../scripts/distribution-tag.ts)

| Tag      | Version shape                | Persistent branch | When to use it                                                  | Install                           |
| -------- | ---------------------------- | ----------------- | --------------------------------------------------------------- | --------------------------------- |
| `latest` | `X.Y.Z`                      | `main`            | Stable release.                                                 | `bun add @aponiajs/common`        |
| `rc`     | `X.Y.Z-rc.N`                 | `release/rc`      | Feature freeze with release-blocking fixes only.                | `bun add @aponiajs/common@rc`     |
| `beta`   | `X.Y.Z-beta.N`               | `release/beta`    | Feature-complete preview for field feedback.                    | `bun add @aponiajs/common@beta`   |
| `alpha`  | `X.Y.Z-alpha.N`              | `release/alpha`   | Early preview whose public API may change without a major bump. | `bun add @aponiajs/common@alpha`  |
| `next`   | Alias                        | None              | Most recently published alpha, beta, or release candidate.      | `bun add @aponiajs/common@next`   |
| `canary` | `X.Y.Z-canary.<stamp>.<sha>` | None              | Disposable automated build of `tanya`.                          | `bun add @aponiajs/common@canary` |

- Stable versions publish only to `latest`. Prereleases use the primary tag for their version. The release gate accepts only `alpha`, `beta`, `rc`, and `canary` as prerelease identifiers.
- After every package publishes successfully on `alpha`, `beta`, or `rc`, the workflow moves `next` to that version. Artifacts always publish under the primary tag first. Canary builds stay on `canary` and never enter the promotion sequence.
- GitHub releases on a channel other than `latest` carry the prerelease flag. All publishable workspace packages share the same version and primary tag for the release.
- The workflows run npm commands outside the checkout because the workspace's `devEngines.packageManager` declares Bun.

## Release Branches

Choose the release branch before starting a change. `bun run release:branch` checks that its primary tag agrees with the workspace version using the mapping above. The four persistent release branches are `release/alpha`, `release/beta`, `release/rc`, and `main`; require **CI / verify** on each of them. `tanya` is the development branch. Pushing it triggers CI, and the release workflow also runs on it, but `scripts/release-branch.ts` maps `tanya` to `latest`, so the branch check rejects a prerelease version on `tanya`: an alpha version resolves to the `alpha` tag. Stable releases promote to `main`. `next` is an npm alias and canary versions exist only inside the publishing job.

1. Start a `feature/<short-kebab-description>` or `fix/<short-kebab-description>` branch from the release branch the change targets. Use `release/beta` for routine contributions, as specified by the repository guide. [Repository guide](../../AGENTS.md)
2. Use a Conventional Commit and bump the version before pushing. After a push, open or confirm an open pull request that targets the same release branch. Use a Conventional Commit title and include the intent, affected packages, and verification results.
3. Apply a fix on the earliest affected channel. Forward-port it through each later channel that needs the fix.
4. For a promotion, create a dedicated branch from the source channel. Run the command for the next channel and open the pull request into that channel. For example, start from `release/alpha`, run `bun run version:beta`, and target `release/beta`. Get explicit sign-off before opening the stable release to `main`.

```text
release/alpha -> release/beta -> release/rc -> main
```

## Required Version Bump

Increase the workspace version before every push. Choose the smallest valid increment for the release. Use one of these commands for a stable increment.

```bash
bun run version:patch
bun run version:minor
bun run version:major
```

On a prerelease branch, run its matching command to advance the counter. To promote, use the command for the destination channel. These examples show what the commands do on an existing prerelease line.

```bash
bun run version:alpha    # 1.0.0-alpha.N -> 1.0.0-alpha.N+1
bun run version:beta     # 1.0.0-alpha.N -> 1.0.0-beta.0
bun run version:rc       # 1.0.0-beta.N  -> 1.0.0-rc.0
bun run version:patch    # 1.0.0-rc.N    -> 1.0.0
```

To open a prerelease line on another increment, run `bun run version:bump -- --release preminor --preid alpha --yes`. The version commands update the workspace manifests, synchronize the internal version references used when packing, refresh `bun.lock`, and verify the result. Commit their output with the change. CI alone stamps canary versions with `bun run release:canary`.

Check the version and its primary tag before opening the pull request. The second tag command prints the workspace's current channel. The last one shows how `1.0.0-rc.2` resolves to `rc` with alias `next`.

```bash
bun run release:verify
bun run release:tag
bun run release:tag 1.0.0-rc.2
```

CI compares the workspace with the previous push or the pull request base. The current verification script rejects lower, invalid, or inconsistent versions. The contributor rule also requires an increase when the comparison would otherwise accept equality. The release workflow separately rejects an existing Git tag for the version. **CI / verify** aggregates independent version, quality, coverage, Vite+ conformance, example integration, packaging, and dependency security jobs. [CI workflow](../../.github/workflows/ci.yml) · [Release verification](../../scripts/verify-release.ts)

## Automated Release Flow

1. Choose the release increment and channel using the matching `version:*` command.
2. If package contents changed, run `bun run release:dry-run` and review what each archive would contain.
3. Build with `bun run build` and run `bun run test:generated-app` to verify the packed CLI and generated application lifecycle.
4. Push the versioned change to its contribution branch. Review **CI / verify**, including the version and distribution tag, package contents, and high-severity dependency advisories.
5. Merge the pull request into the matching release branch after the required checks pass.
6. The release workflow validates the version and branch, then creates the matching `vX.Y.Z` tag and GitHub release. It marks alpha, beta, and release candidate releases as prereleases.
7. The npm workflow requires its CodeQL analysis job before publication. It verifies the workspace, builds and packs the packages, and publishes the archives under the primary tag. It then moves `next` for alpha, beta, or release candidate builds. Resolve any open CodeQL alerts before publishing.
8. Verify that the release has its CycloneDX software bill of materials (SBOM). Check how the release was triggered to determine whether you need to attach it separately. [Software bill of materials](#software-bill-of-materials)

Use the version scripts and the workflows for package versions, Git tags, and npm tags. The automatic release workflow runs only on `release/alpha`, `release/beta`, `release/rc`, `tanya`, and `main`. It rejects a branch whose expected tag differs from the version's primary tag. [Release workflow](../../.github/workflows/release.yml) · [Publish workflow](../../.github/workflows/publish.yml)

### Publishable packages

Use this list to check that all 44 publishable packages reached npm. The `aponiajs` facade remains private. [Package catalog](../reference/packages.md)

1. `@aponiajs/common`
2. `@aponiajs/core`
3. `@aponiajs/compiler`
4. `@aponiajs/lifetimes`
5. `@aponiajs/client`
6. `@aponiajs/platform-h3`
7. `@aponiajs/platform-hono`
8. `@aponiajs/platform-node`
9. `@aponiajs/platform-deno`
10. `@aponiajs/platform-elysia`
11. `@aponiajs/schematics`
12. `@aponiajs/cli`
13. `create-aponia`
14. `@aponiajs/devtools`
15. `@aponiajs/cron`
16. `@aponiajs/graphql`
17. `@aponiajs/cors`
18. `@aponiajs/testing`
19. `@aponiajs/openapi`
20. `@aponiajs/mcp`
21. `@aponiajs/cache`
22. `@aponiajs/events`
23. `@aponiajs/http`
24. `@aponiajs/rate-limit`
25. `@aponiajs/security`
26. `@aponiajs/session`
27. `@aponiajs/compression`
28. `@aponiajs/auth`
29. `@aponiajs/queue`
30. `@aponiajs/database`
31. `@aponiajs/microservices`
32. `@aponiajs/serverless`
33. `@aponiajs/nitro`
34. `@aponiajs/cloudflare`
35. `@aponiajs/view`
36. `@aponiajs/config`
37. `@aponiajs/cqrs`
38. `@aponiajs/mapped-types`
39. `@aponiajs/serve-static`
40. `@aponiajs/terminus`
41. `@aponiajs/metrics`
42. `@aponiajs/opentelemetry`
43. `@aponiajs/idempotency`
44. `@aponiajs/redis`

The workflow publishes in archive path order. The artifact directories encode the dependency order, so `@aponiajs/lifetimes` publishes before `@aponiajs/core`, which depends on it. Use the workflow logs for the actual order and the results of each publish. [Publish workflow](../../.github/workflows/publish.yml)

## Canary Flow

Use **Publish canary build** for an automated preview of `tanya`. It runs on a weekday schedule or manual dispatch from `tanya`. The workflow derives `X.Y.Z-canary.<stamp>.<sha>` from the committed version and commit, stamps the manifests inside CI, and runs the workspace quality and audit commands before publishing under `canary`.

The stamped version stays inside the build. Canary builds create no Git commit or tag and receive no `next` alias. Cut a regular prerelease for a version that needs promotion. The publish policy for open CodeQL alerts also applies to canary builds. Check it before manual dispatch because the canary workflow does not declare the release workflow's CodeQL job dependency. [Canary workflow](../../.github/workflows/canary.yml)

## Software Bill of Materials

Use the software bill of materials (SBOM) to see what the release resolved from `bun.lock`. Run `bun run release:sbom` to write `sbom.cdx.json`, or pass a path to choose another destination.

The CycloneDX 1.5 document records every resolved dependency's name, version, package URL (purl), and available lockfile integrity hash. It encodes SHA-512 and other supported hashes in hex and includes each workspace member at its manifest version. The sorted component list determines the serial number, so the same lockfile yields the same document identifier across machines. The generator uses the CycloneDX project's own library.

The `sbom` job runs when a published-release event triggers the npm workflow. It uses job-scoped `contents: write` to attach the file with `gh release upload`. The automated release uses the workflow's `GITHUB_TOKEN` to create the GitHub release, so that event does not start a second run. For that path or a manual npm dispatch, generate the file from the release checkout and attach it separately. [SBOM generator](../../scripts/sbom.ts) · [GitHub workflow triggers](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow#triggering-a-workflow-from-a-workflow)

## npm Authentication

Configure trusted publishing for each public npm package so the workflow can authenticate with short-lived OpenID Connect (OIDC) credentials. Use these values in the npm trusted publisher settings.

| Field          | Value         |
| -------------- | ------------- |
| Organization   | `aponiajs`    |
| Repository     | `aponiajs`    |
| Workflow       | `publish.yml` |
| Environment    | `npm`         |
| Allowed action | `npm publish` |

The publish job uses `contents: read` and `id-token: write`. Trusted publishing associates provenance with public package archives.

For a package's first publication, create the `npm` GitHub environment and add `NPM_TOKEN` as an environment secret. Run the workflow once, configure trusted publishing for each package, then remove the bootstrap token.

## Manual Publishing

Use the **Publish npm packages** workflow to retry a release that failed before uploading any archives. Select the release ref and enter its expected package version so `bun run release:verify` can reject a mismatch. Leave the tag input on `auto` to use the version-derived channel. An explicit tag must be one of the version's allowed tags. The workflow publishes to the primary tag first and applies aliases afterward.

For a partial publication, check the logs and npm to see which package versions and aliases reached the registry. Every retry starts with the first archive, and npm rejects an already-published package version. Correct the failure and use a new synchronized version through the normal release flow to publish the full set.

Before dispatching a retry, verify the intended ref locally with `bun run release:verify` and `bun run release:tag`. The workflow runs the same CodeQL analysis and workspace checks as an automatic release. [Publish workflow](../../.github/workflows/publish.yml) · [Release chapter](../learn/16-releasing.md)
