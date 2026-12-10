# Migrating to v2

This guide moves an application from AponiaJS v1 to v2. Read it before
running the codemod: the codemod rewrites what a rewrite can prove, and
this guide covers the rest. The eight breaking changes are listed in
order, each with what changed, what to do, and what the codemod does for
you. What does not break: `@Module`, `@Controller`, `@Injectable`,
`forRoot`/`forRootAsync`, `ModuleRef`, the five lifecycle hooks, and the
`HttpPolicy` seam all keep their v1 contracts.

## The path

1. Move the whole service at once. Do not install v1 and v2 together in
   one project expecting them to run together: packages with the same name
   in different majors share tokens and symbols and will collide.
2. Run the codemod: `aponia upgrade --to 2`. It bumps the dependencies,
   rewrites the lifetime imports, the `register` aliases, and the
   `version:promote` script, then prints the manual steps.
3. Work through the manual steps below. Each names the file or surface to
   review.
4. Run the gates: `bun run check`, `bun test`, and
   `bun run test:examples` where they apply. Fix what fails; do not ship
   with a failing gate.

## 1. `register` / `registerAsync` are removed

`forRoot`/`forRootAsync` are canonical. The aliases are gone, not
deprecated.

```ts
// Before
CacheModule.register({ ttl: 60 });
CacheModule.registerAsync({ useFactory: () => ({ ttl: 60 }) });

// After
CacheModule.forRoot({ ttl: 60 });
CacheModule.forRootAsync({ useFactory: () => ({ ttl: 60 }) });
```

The codemod rewrites every `.register(` and `.registerAsync(` call on a
receiver ending in `Module`. It leaves `PluginModule.register` unchanged:
that is the native plugin API, not a builder alias.

## 2. The `compiler` name breaks: borrow content moves to `lifetimes`

`@aponiajs/compiler` is the real build-time compiler in v2. The
borrow/lifetime surface it held in v1 — `LifetimeScope`, `withLifetime`,
`Scoped`, `AsyncRwLock`, `RwCell`, `provideSharedState`,
`SharedStateService`, `createStateMachine`, `once`, `Owned`, and the
`Borrow*`, `Lifetime*`, `SharedState*`, and `StateMachine*` types — moved
to `@aponiajs/lifetimes`. There is no alias.

```ts
// Before
import { LifetimeScope, withLifetime } from "@aponiajs/compiler";

// After
import { LifetimeScope, withLifetime } from "@aponiajs/lifetimes";
```

The codemod rewrites imports that name lifetime members. A mixed import
splits into two statements: lifetime members move to
`@aponiajs/lifetimes`, the rest stay on `@aponiajs/compiler`, because they
already name the new compiler.

## 3. The `aponiajs` barrel is filled

The previously empty `aponiajs` facade now re-exports the settled surface.
Prefer importing each package directly — `import { Module } from
"@aponiajs/common"` — so the dependency stays explicit. The codemod does
not rewrite barrel imports; review them by hand.

## 4. Guard semantics: any falsy value rejects

A guard returning `false`, `null`, or `0` now rejects the request on
every path. In v1, some paths treated a falsy return as "no opinion" and
let the request through; that fail-open is closed. A guard that returned
a falsy value to mean "no opinion" must return a truthy value or throw.
Review every custom guard. The codemod cannot apply this change.

## 5. `ValidationPipe` and unknown validators throw at boot

A validator of an unknown kind now throws while the application boots,
instead of passing the value through unvalidated. Review every custom
validator and every `ValidationPipe` usage. A validator that relied on
the silent pass-through must be replaced with a Standard Schema or
TypeBox validator. The codemod cannot apply this change.

## 6. Rate-limit default key is per-user/IP

The default rate-limit key changed from one global bucket to one bucket
per user or IP. A deployment that relied on the global bucket must set
its key explicitly. Review rate-limit configuration. The codemod cannot
apply this change.

## 7. Elysia-only APIs leave the neutral surface

Elysia-only APIs are removed from the neutral surface or moved to
`@aponiajs/platform-elysia`. Review imports of Elysia-only APIs from
neutral packages and replace each with the neutral equivalent, or import
it from the platform package where the application genuinely needs the
Elysia primitive. The codemod cannot apply this change.

## 8. GraphQL: guard chain enforced, introspection off in production

The GraphQL endpoint now runs through the guard chain, and
introspection and GraphiQL are off in production. A client that relied on
unauthenticated introspection must authenticate or be served another
way. Review the GraphQL setup. The codemod cannot apply this change.

## The `compat` package

`@aponiajs/compat` ships the v1 APIs as a shim with deprecation warnings
for applications that cannot move to ahead-of-time generation yet. It is
not done: it needs the alpha.0 breaking-change commit before it can be
written, and the codemod plus this guide cover the mapping in the
meantime. An application on `compat` runs slower than one on the v2
kernel; the package exists to buy time, not to keep v1 performance.

## The `version:promote` script is removed

Promoting a release candidate to `latest` is `bun run version:patch`.
The codemod rewrites the script key in `package.json`. The
`version:patch`, `version:minor`, `version:major`, `version:alpha`,
`version:beta`, and `version:rc` scripts are unchanged.

## Verification

```bash
bun run check
bun test
```

- [Aponia CLI](../tooling/cli.md)
- [Releasing npm packages](./releasing.md)
- [v2 cut checklist](./v2-cut-checklist.md)
