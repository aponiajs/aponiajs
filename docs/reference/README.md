# Reference

Use this section when you need to choose an AponiaJS package, check an export, or make a decision about compatibility, support, or deployment security. For an introduction to building an application, start with the [learning path](../learn/README.md).

## When to read what

| Page                                           | Use it to                                                                                                                        |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| [Packages](./packages.md)                      | Find the npm install command for a capability or check whether a package is private to the workspace.                            |
| [API reference](./api.md)                      | Confirm that a published package exposes a name and check whether it is a value or a type.                                       |
| [Feature status](./feature-status.md)          | Check a package's implementation evidence and identify capabilities your application or deployment must supply.                  |
| [Stability and the public API](./stability.md) | Decide whether a contract is public and what version and evidence a change requires.                                             |
| [Support and release lifetime](./support.md)   | Check which release receives a fix, where to file a report, and when to expect a response.                                       |
| [Threat model](./threat-model.md)              | Find the control for a trust boundary and check what your deployment still needs to enforce.                                     |
| [Benchmarks](./benchmarks.md)                  | Read what the request-path benchmark measures and what the last recorded run showed.                                             |
| [Bun API audit](./bun-api-audit.md)            | Find every direct Bun API use at the Phase 0 base commit and its Node.js equivalent; the audit is a frozen, superseded snapshot. |

## Start here

When planning an upgrade, check your version's support window and use the package catalog to find the current release. Read the changelog linked from the catalog for migration steps between the two versions. [Support and release lifetime](./support.md) · [Packages](./packages.md)

Maintainers regenerate the API reference with `bun run docs:api` after updating `docs/public-api.json`. Run `bun test scripts/docs-index.spec.ts scripts/docs-links.spec.ts` to verify the index and its links.

Return to the [documentation index](../README.md).
