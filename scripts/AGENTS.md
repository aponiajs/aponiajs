# scripts — Agent Guide

Read the [repository guide](../AGENTS.md) first. This directory holds the release
and documentation guards that CI enforces.

| File                             | Owns                                                                                                                                                                                                                                           |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `distribution-tag.ts`            | The single mapping from a version to its npm channel, plus canary stamps                                                                                                                                                                       |
| `update-elysia-version.ts`       | Synchronize the pinned Elysia version across manifests, templates, and docs                                                                                                                                                                    |
| `release-branch.ts`              | The enforced mapping from persistent release branches to primary tags                                                                                                                                                                          |
| `packages.ts`                    | The single source of truth for the workspace package list and publish order                                                                                                                                                                    |
| `pack.ts`                        | The single pack script behind `release:dry-run` and the publish/canary workflows: dry-run packs every publishable package from that list, `--destination <dir>` writes the real tarballs, `--print-names` prints the publishable package names |
| `verify-packaging.ts`            | publint and attw over every publishable package's packed tarball                                                                                                                                                                               |
| `verify-release.ts`              | The release gate: synchronized version, valid SemVer, allowed tag                                                                                                                                                                              |
| `sync-version-references.ts`     | Version references in the Bun lockfile                                                                                                                                                                                                         |
| `workspace-versions.ts`          | The list of manifests that must share one version                                                                                                                                                                                              |
| `canary-version.ts`              | Stamping `X.Y.Z-canary.<stamp>.<sha>` in CI, never committed                                                                                                                                                                                   |
| `coverage-gate.ts`               | Aggregate LCOV floor and runtime-source completeness                                                                                                                                                                                           |
| `public-api.ts`                  | The frozen public surface snapshot and its verify/freeze entries                                                                                                                                                                               |
| `build-docs-site.ts`             | The static documentation site: categories, heading ids, and redirects                                                                                                                                                                          |
| `benchmark.ts`                   | The in-process request-path benchmark run by `bun run bench`                                                                                                                                                                                   |
| `sbom.ts`                        | The CycloneDX SBOM generated from `bun.lock` for a release                                                                                                                                                                                     |
| `agent-guides.spec.ts`           | Guide inventory, aliases, and mandatory per-turn `RULES.md` loading                                                                                                                                                                            |
| `ci-workflows.spec.ts`           | Complete CI, publish, packaging, and dependency-security command matrix                                                                                                                                                                        |
| `cli-runtime-surface.spec.ts`    | The runtime surface `@aponiajs/cli` repeats by hand                                                                                                                                                                                            |
| `source-layout.spec.ts`          | Package owner directories, barrels, type-only modules, local imports                                                                                                                                                                           |
| `plugin-standard.spec.ts`        | The platform standard: a package imports a runtime only as a tracked debt                                                                                                                                                                      |
| `toolchain-config.spec.ts`       | The decorator transpiler options and the single Bun version pin                                                                                                                                                                                |
| `package-llms.spec.ts`           | The `llms.txt` every published package ships and lists in `files`                                                                                                                                                                              |
| `published-packages.spec.ts`     | The npm publication record behind `docs/reference/packages.md`                                                                                                                                                                                 |
| `build-api-reference.ts`         | The generated `docs/reference/api.md` index of every public export                                                                                                                                                                             |
| `api-reference.spec.ts`          | The generated page stays current with `docs/public-api.json`                                                                                                                                                                                   |
| `governance.spec.ts`             | Changelog, code of conduct, roadmap, and issue/pull-request templates                                                                                                                                                                          |
| `retired-literals.spec.ts`       | Literals a published surface may no longer state                                                                                                                                                                                               |
| `documentation-versions.spec.ts` | Release stamps in the published documents                                                                                                                                                                                                      |
| `api-docs.spec.ts`               | JSDoc completeness over every package barrel the API reference builds from                                                                                                                                                                     |
| `*.spec.ts`                      | Guard tests over the above and over documentation wording                                                                                                                                                                                      |
| `docs-site.spec.ts`              | Page coverage, navigation groups, redirects, anchors, and link rewriting                                                                                                                                                                       |
| `docs-links.spec.ts`             | Relative links, internal anchors, blob links, and the redirect map                                                                                                                                                                             |
| `docs-index.spec.ts`             | One root index, one README per category, and reachability of every page                                                                                                                                                                        |
| `docs-claims.spec.ts`            | Package counts, publish order, npm split, and the library sample version                                                                                                                                                                       |
| `public-api.spec.ts`             | Barrel parsing, difference reporting, and the committed snapshot                                                                                                                                                                               |
| `workflow-actions.spec.ts`       | Third-party workflow actions pinned to commit SHAs                                                                                                                                                                                             |

## Invariants

- The distribution channel is derived from the version, never chosen by hand:
  stable → `latest`, `-alpha.N` → `alpha`, `-beta.N` → `beta`, `-rc.N` → `rc`,
  `-canary.*` → `canary`, with `next` applied only as an alias over the newest
  `alpha`, `beta`, or `rc`. Any other prerelease identifier fails the gate.
- A prerelease can never take `latest`, and a stable version can never take a
  prerelease tag. Both directions are tested.
- Persistent release branches map to primary tags: `tanya` → `alpha` and
  `beta` (the development branch), `main` → `latest` (stable), and
  `release/rc` → `rc`. A version whose tag is outside its branch's set fails
  the branch check. `next` is an alias and canary versions are ephemeral, so
  neither gets a branch.
- `verify-release.ts` prints `Verified synchronized release version X.`
  verbatim; `verify-release.spec.ts` asserts that line. Add new output on new
  lines instead of rewording it.
- Every release script keeps its `if (import.meta.main)` block a single call of
  an exported entry function, and that function returns its result instead of
  exiting. `scripts/*.spec.ts` calls the function directly so the coverage lane
  records the entry body, and keeps a subprocess case only for what the process
  itself proves: the exit code and the output that reaches the terminal.
- A release script appends to the GitHub Actions output file named by
  `GITHUB_OUTPUT`, which creates the file when a pipeline runs the script before
  the file exists. The append replaces a read-then-rewrite, so a path whose
  directory is missing or unwritable still fails instead of being ignored.
- `build-docs-site.ts` owns the published site and nothing else: it reads the
  repository Markdown, rewrites links that stay inside `docs/`, points a link
  that leaves it at the repository blob URL, renders GitHub-compatible heading
  ids, and serves `docs/redirects.json` as static redirects outside navigation
  and search. It never invents content, so a page missing from the site means a
  page missing from `docs/`. The generated output is `docs-site/`, which is
  ignored by Git.
- `docs-links.spec.ts` and `docs-index.spec.ts` hold the structure the site
  renders: a link or anchor that works in the guard works in the site, and a
  page no index links is a failure. `docs-claims.spec.ts` derives the package
  counts, publish order, and library sample from the workspace rather than a
  second hand-maintained list.
- Guard specs make documentation part of the test suite. A wording edit in
  `README.md`, `docs/tooling/cli.md`, `docs/reference/packages.md`, or `packages/cli/README.md`
  can fail `bun test`.
- `agent-guides.spec.ts` prevents removal of the root guide's mandatory
  per-turn `RULES.md` loading sequence.
- `source-layout.spec.ts` protects the domain-first package layout. Update the
  guide and guard together when a real new source domain is introduced.
- `cli-runtime-surface.spec.ts` reads `@aponiajs/common`'s own source and
  holds the CLI's hand-copied analysis to it. A decorator, a metadata key, or
  a union member the runtime declares that no CLI analysis accounts for fails
  the guard, and the failure names the analysis to teach. `Catch` and its
  metadata key are the two stated exceptions, because a filter class reaches a
  generated module as an imported reference and its own decorator runs when
  that class loads. A floor under the runtime scan and named required entries
  keep a reader that stopped matching from passing by finding nothing. It also
  reads two platform-owned artifact shapes — `AponiaInvokerArtifact` and
  `AponiaModuleDescriptorArtifact` — and holds the CLI's `ControllerInvokerProvenance`
  type, the `moduleDescriptorArtifact` object literal the descriptor emitter
  writes, and the token-form correspondence for `AnalyzedTokenKind` to them, in
  both directions. The rest of what the CLI repeats from
  `packages/platform-elysia` — the `defineModule` and `defineControllerRoutes`
  bodies, the gateway plan fields, and the invoker-map shapes — is not part of
  it.
- `package-llms.spec.ts` requires every published package to ship an `llms.txt`
  listed in its manifest `files` array, opening with an `H1` naming the package,
  a blockquote summary, and links that resolve. It discovers packages from the
  workspace, so a new published package is covered without editing the guard;
  `packages/aponiajs` is the pinned private exception.
- Every push must raise the synchronized workspace version. Run the smallest
  valid `bun run version:*` and commit its output.
- `toolchain-config.spec.ts` holds two configuration invariants. The shared
  `tsconfig.base.json` declares `experimentalDecorators` and
  `emitDecoratorMetadata`, every package `tsconfig.json` extends it, and the
  spec resolves the `extends` chain to hold the effective values, because Bun
  reads the transpiler configuration from the process working directory and a
  package without them silently serves `404` from its own directory. And the
  Bun version is identical in `package.json`
  (`packageManager` and `devEngines`), `mise.toml`, every workflow's
  `bun-version`, the starter manifest, and the README badge — `packageManager` is
  the source of truth and the rest are asserted against it. Move all of them in
  one change; a version that drifts between them passes locally and fails in CI,
  or measures a release nobody else ran.

## Tests

`bun test scripts/` runs the guards. They are part of the default Bun lane.
