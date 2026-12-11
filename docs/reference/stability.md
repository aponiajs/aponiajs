# Stability and the Public API

Use this policy when choosing a framework API or reviewing a change to one. It defines public contracts, supported toolchain versions, and the evidence contributors must provide.

Stable releases have followed semantic versioning since `1.0.0`. A breaking change requires a major release. Additive exports belong in minor releases, and backward-compatible fixes belong in patch releases. Bun installs from npm's `latest` tag by default. The `alpha`, `beta`, and `rc` channels preview upcoming releases. [Package catalog](./packages.md) · [Releasing](../operations/releasing.md)

## Compatibility

| Component        | Supported contract                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Bun              | `1.4.5`, pinned by `packageManager` and used in CI                                                                                         |
| Elysia           | `2.0.0-rc.4`, the exact peer version for `@aponiajs/platform-elysia`                                                                       |
| TypeBox          | `^1.4.6`, a peer of the Elysia adapter. `@aponiajs/common` uses it only at compile time.                                                   |
| TypeScript       | The repository toolchain. Decorated applications enable `experimentalDecorators` and `emitDecoratorMetadata` in their own `tsconfig.json`. |
| Operating system | Bun-supported operating systems exercised by the CI lane                                                                                   |

If a decorated route unexpectedly returns `404`, check the `tsconfig.json` for the directory where Bun starts. Without the decorator settings, the route can be absent even when bootstrap succeeds. Incompatible native route registration can raise `UNSUPPORTED_ELYSIA_VERSION`. [Install and generate](../learn/02-install-and-generate.md) · [Elysia compatibility](../platforms/elysia-compatibility.md)

## What counts as public

Import from the package entrypoint. The published entrypoint is built from the workspace's public barrel at `src/index.ts`. The source layout guard enforces one public barrel per importable package. `create-aponia` exposes a binary, which its entrypoint test covers.

| Surface                               | Where to find it                                                              | How it is checked                                       |
| ------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------- |
| Package exports                       | `packages/*/src/index.ts`                                                     | `docs/public-api.json` and `bun run api:verify`         |
| Decorators, metadata keys, and tokens | `@aponiajs/common`                                                            | `aponia manifest` and the framework contract tests      |
| Descriptor shapes                     | `defineModule`, `defineController`, provider helpers, and gateway definitions | `scripts/framework-contract.spec.ts`                    |
| Error codes and details               | `AponiaErrorCode` and documented package error codes                          | Focused tests and package documentation                 |
| HTTP contract                         | Route schema slots, Problem Details, and status helpers                       | Platform tests and documentation                        |
| CLI commands and JSON output          | `@aponiajs/cli`                                                               | CLI tests and documentation guards                      |
| Library contract                      | `aponia.library.json`                                                         | `aponia library check` and its tests                    |
| Agent surface                         | `aponia manifest`, `aponia agent init`, and library checks                    | CLI tests and [Agent documentation](../agent/README.md) |

## Change classification

Compare the behavior callers observe before and after the change. Review parameter and return semantics in tests even when exported names stay the same.

| Change                                                         | Release class               | Required evidence                                                                    |
| -------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------ |
| Documentation, comments, or formatting with unchanged behavior | Patch                       | `bun run docs:build`, `bun test scripts`, and `bun run check`                        |
| Additive option, overload, or export                           | Minor                       | Snapshot diff, tests, documentation, package README, and `llms.txt`                  |
| Changed default, parameter type, or returned shape             | Review as breaking          | A migration note in the affected page and tests for both paths                       |
| Removed or renamed export, route contract, or error code       | Major                       | Deprecation first where practical, a snapshot diff, and a migration note             |
| Experimental API change                                        | May ship in a minor release | The same test evidence as stable code and an experimental label in the documentation |

## The frozen snapshot

`docs/public-api.json` records the names exported by each published package barrel and classifies each name as a value or a type. The generated [API reference](./api.md) uses this snapshot. Review and tests cover signatures and behavior.

- `bun run api:verify` compares the live barrels with the snapshot. It reports added or removed exports, changes between value and type, and packages missing on either side.
- `bun run api:freeze` regenerates the snapshot from the live barrels. Review the diff for every intentional public change.
- `scripts/public-api.spec.ts` runs the comparison during `bun run test:coverage`. An unrecorded export change fails the test.

## Deprecation and removal

Keep a deprecated export available and mark it with `@deprecated` in its JSDoc. Name the replacement in the JSDoc and the documentation page. Describe the transition in the release notes. Consumers find deprecations in those sources and in the type surface.

Remove a deprecated stable export in a major release. For a prerelease removal on a pre-`1.0.0` line, publish a release note and update the documentation. Runtime deprecation warnings are outside the contract.

## Experimental surface

Mark an experimental API in its documentation and package README. Its compatibility rules allow breaking changes in a minor release. The Nitro 3 release-candidate adapter is experimental. For implementation and test status by package, see [Feature status](./feature-status.md).

## Changing the surface

1. Change the owning package's `src/` and add focused tests for the public contract.
2. Run `bun run check` and the affected package test lane.
3. Run `bun run api:freeze` and review the snapshot diff. Refresh the generated API page with `bun run docs:api`.
4. Update the package README, `llms.txt`, and the owning documentation page.
5. Bump the synchronized version with the matching `version:*` command. The version determines the npm tag. [Releasing](../operations/releasing.md)
6. Run `bun run test:coverage`, `bun run test:vite-plus`, and `bun run test:examples`. Run `bun run release:dry-run` when published package contents change.

Run `bun run api:verify` after updating the snapshot. A successful check confirms that the public names and export kinds match the live barrels.

## Support and disclosure

Check whether your release receives fixes in [Support and release lifetime](./support.md). File security reports privately through the process in [SECURITY.md](../../SECURITY.md). A security fix that changes a public contract follows the same snapshot, documentation, and version rules as other public changes. [Threat model](./threat-model.md)
