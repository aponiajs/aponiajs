# Support and Release Lifetime

Before reporting a problem, check which release channel receives fixes and where to file your report. This policy covers published AponiaJS packages and their documented contracts.

## Channels and support windows

| Channel           | When it is supported                    | Fix policy                                                                                  |
| ----------------- | --------------------------------------- | ------------------------------------------------------------------------------------------- |
| `latest` (stable) | Current stable line                     | Security fixes on the newest patch. The previous minor receives security fixes for 90 days. |
| `rc`              | Active release candidate (`X.Y.Z-rc.N`) | Security fixes until the stable release ships.                                              |
| `beta`            | Active beta preview (`X.Y.Z-beta.N`)    | Security fixes on the newest release of the channel.                                        |
| `alpha`           | Active alpha preview (`X.Y.Z-alpha.N`)  | Security and critical correctness fixes on the newest release of the channel.               |
| `canary`          | Outside the support window              | Automated CI previews have no fix commitment.                                               |

During prerelease development, a fix moves forward through the channels. Upgrade from a superseded alpha or beta to pick up the fix. A long-term support (LTS) line requires a stable release to run in production for a release cycle. The project has yet to open an LTS branch.

Release promotion follows `release/alpha` → `release/beta` → `release/rc` → `main`. A fix for a published stable release enters through the channel that matches its severity and follows the same promotion process. [Releasing](../operations/releasing.md)

## Response targets

One maintainer handles reports. The times below are response and fix targets. The project offers no contractual service-level agreement.

| Stage                            | Target                 |
| -------------------------------- | ---------------------- |
| Acknowledge a security report    | 3 business days        |
| Triage and assign severity       | 7 business days        |
| Fix or mitigate a critical issue | 7 days after triage    |
| Fix a high-severity issue        | 30 days after triage   |
| Fix a medium-severity issue      | 90 days after triage   |
| Fix a low-severity issue         | Next scheduled release |
| Acknowledge a defect report      | 7 business days        |

Coordination with an upstream project or npm may extend a target. The maintainer explains the delay in a status update.

## What support covers

Support covers the published package and release named in the report, the contracts in this documentation and the package READMEs, and the release guards. Those guards check synchronized versions, the publish matrix, the public API snapshot, and the documentation.

The application team owns its handlers and data model, its third-party stores, brokers, and database clients, and its deployment configuration. If a report traces back to application behavior, the maintainer explains the cause and points to the applicable framework contract.

## Reporting

- Report a suspected vulnerability privately from the repository's GitHub Security tab. Keep the report out of public issues. [Security policy](../../SECURITY.md)
- For defects and questions, open a GitHub issue. Include the package name, the version, and a reproduction.

## Verification

Run the repository guards from the workspace root to verify the release metadata and package layout that support depends on.

```bash
bun test scripts
bun run release:verify
bun run release:dry-run
```

`release:verify` checks the current checkout's manifests and lockfile. A successful check reports `Verified synchronized release version X.` with the actual version. To check the version against a target branch's channel, pass the branch name to `release:branch`, as in `bun run release:branch main` for a stable version. [Releasing](../operations/releasing.md)

## Design partners

The next scope decision in Wave 4 of the hardening plan depends on evidence from real applications. A design partner uses AponiaJS on a real project and reports gaps it encounters. [Roadmap](../../ROADMAP.md)

- The team receives a migration review, a direct channel to the maintainer, and priority for fixes ahead of the general backlog.
- The team gives permission to describe its use case, with anonymization where needed. It provides a reproduction for each defect and reviews any documentation it had to work around.
- Partners use the same security reporting process and response targets. Participation creates no support contract or service-level agreement. Prerelease APIs can change. [Security policy](../../SECURITY.md)

The project has yet to confirm external production use. The design-partner program remains open, and reports from participating teams inform further Nest compatibility work. [Stability and the public API](./stability.md)
