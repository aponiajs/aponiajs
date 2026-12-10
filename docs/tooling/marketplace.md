# Marketplace

The marketplace is the curated catalog of libraries an Aponia application
can add: first-party packages shipped in this repository, and community
packages found through npm. This page states the curation policy, the trust
levels, and how to propose an entry. The catalog itself is data, not a
hosted registry: it lives in `packages/cli/src/library/catalog.ts`, and
`aponia library search` reads it.

## What is in place

- The bundled catalog holds 31 first-party entries, each with a kind, a
  description, compatibility, a trust level, and tags. Every `official`
  entry names a published workspace package; `scripts/library-catalog.spec.ts`
  enforces that.
- `aponia library search` searches the catalog by name, kind, description,
  or tag, and searches npm for community packages tagged `aponia-library`.
- The first-party entries cover the observability surface
  (`@aponiajs/metrics`, `@aponiajs/terminus`, `@aponiajs/opentelemetry`),
  the data and messaging packages (`@aponiajs/database`, `@aponiajs/queue`,
  `@aponiajs/microservices`, `@aponiajs/redis`, `@aponiajs/cqrs`), the
  application packages (`@aponiajs/config`, `@aponiajs/view`,
  `@aponiajs/serve-static`, `@aponiajs/mapped-types`,
  `@aponiajs/idempotency`, `@aponiajs/lifetimes`), and the typed client
  (`@aponiajs/client`).

## Trust levels

| Level                | Meaning                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `official`           | A package published from this repository. The guard spec requires the name to match a published workspace package. |
| `community-reviewed` | A community package a maintainer reviewed against the library contract.                                            |
| `unverified`         | A package found through npm search, not reviewed. Search results from the registry arrive at this level.           |

## Proposing an entry

An entry is a record, not a publication: adding one does not publish
anything. To propose a first-party entry, add it to the bundled catalog
with kind, description, and tags; the guard fails the change when the name
is not a published workspace package. To propose a community entry, publish
the package with the `aponia-library` keyword and a README that states the
Aponia version it supports; it becomes searchable through the registry
search, and a maintainer promotes it to `community-reviewed` after checking
it against the library contract in [Authoring a library](./libraries.md).

## What remains

The full marketplace content is a later step: a hosted listing with
versions, download counts, and per-entry documentation links; a review
queue for `community-reviewed` promotions; and a deprecation signal for
entries whose compatibility falls behind the current release. None of that
exists yet, and this page does not claim otherwise. What exists is the
catalog structure, the search command, and the first curated entries.

## Verification

```bash
bun test scripts/library-catalog.spec.ts
```

- [Authoring a library](./libraries.md)
- [Aponia CLI](./cli.md)
