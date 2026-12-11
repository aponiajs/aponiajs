# Bun API audit (Phase 0)

This page lists every direct Bun API use in the AponiaJS v2 codebase at the Phase 0
base commit, with the Node.js equivalent each one needs. It serves the
`platform-node` work (D-02): the blockers are what a Node listener cannot do yet,
and the shim items are the mechanical ports. It deliberately changes no code and
does not decide the Node version floor — that is one of the open questions at the
end.

- **Status:** audit only — no code was refactored, removed, or replaced. Nothing in this
  document changes runtime behavior.
- **Base:** `tanya` at `cee68d3` (after the wave-1 merges, follow-ups, gates, and the
  rust-diagnostics merge).
- **Branch:** `p0/bun-audit`.
- **Date:** 2026-12-10.
- **Why this list exists:** D-02 makes Node.js a first-class runtime, and the plan
  (Phase 0) forbids any later phase from starting until every direct Bun API use is
  listed, because every direct Bun call is a portability risk for Node. This is that
  list.

**Superseded (2026-12-11).** This audit is a frozen snapshot at base
`cee68d3`; its numbers are kept as recorded and are not updated. Since
the audit, `@aponiajs/platform-node` shipped in Wave 2, so the 12
blockers below are resolved. The `download-file.ts` paths it cites were
renamed to `file.ts` in commit `5a70818`. The workspace now has 44
publishable packages (45 total), not the 40 this audit counted. Read it
as the Phase 0 record, not as a current TODO list.

## Method

The audit ran these searches against the base commit [verified]:

```sh
grep -rn "Bun\." packages/*/src --include="*.ts"          # 105 non-spec lines, 513 spec lines
grep -rn "Bun\." packages/*/test --include="*.ts"          # 26 lines
grep -rn "Bun\." scripts/ examples/ tools/ packages/*/bin/ --include="*.ts" --include="*.js" --include="*.mjs"
                                                            # 270 lines
grep -rn 'from ["'"'"']bun["'"'"']' packages/ scripts/ examples/ tools/ --include="*.ts"
                                                            # `from "bun"` imports
grep -rn "globalThis\.Bun" packages/ scripts/ examples/    # 2 hits: stub save/restore in packages/view/test/view.conformance.ts:17,29 — not Bun API calls
```

Every hotspot named in the plan was then read in context rather than trusted from the
grep line alone: `Bun.password` in `packages/auth`, `Bun.file` / `Bun.write` in the
CLI and the platforms, `Bun.build` / `Bun.BunPlugin` in the build plugin,
`Bun.spawn` / `Bun.spawnSync` in the CLI commands, `Bun.argv` in both `bin/`
entrypoints, `Bun.version` in `aponia info`, `Bun.serve` in the Hono/H3 hosts, and
`Bun.sleep` plus the other `Bun.*` uses in spec files.

Node equivalents named below were checked by running them on Node v24.22.1 on this
machine [verified], except where the row says otherwise. The `Bun.password`
cross-compatibility check ran a real round-trip: a hash produced by
`Bun.password.hash` on Bun 1.4.4 was reproduced byte-for-byte by Node's
`crypto.argon2Sync('argon2id', { message, nonce, parallelism, tagLength, memory, passes, type })` with the same salt and parameters, compared with
`crypto.timingSafeEqual` [verified].

## How to read this document

**Scope** — where the use lives:

| Scope       | Meaning                                                                                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime     | Shipped package source that runs inside an application's process. A use here must be resolved before `platform-node` can serve that feature on Node.                                        |
| Dev tooling | The CLI, schematics, release scripts, and examples. These run in a developer's or CI's process, not in the application. They gate `platform-node` only if the tool itself must run on Node. |
| Test-only   | Spec files, conformance fixtures, and guard tests. They gate the test suite running on Node, not applications.                                                                              |

**Severity** — what `platform-node` must do about the use:

| Severity     | Meaning                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Blocker      | No drop-in Node equivalent exists, or the replacement needs a design decision, a new dependency, or security review. `platform-node` cannot serve this feature until it is resolved. |
| Needs a shim | A small adapter over Node's standard library suffices (`node:fs`, `node:child_process`, `node:crypto`). The work is mechanical once the adapter exists.                              |
| Trivial      | A one-line swap (`Bun.env` to `process.env`, `Bun.argv` to `process.argv`, `Bun.version` to `process.version`).                                                                      |
| Test-only    | The use lives in a test file. It needs a test-runner decision, not a runtime abstraction.                                                                                            |

**Claim labels** — every concrete claim in this document carries one:

- `[verified]` — the author ran it or read the code.
- `[claimed-but-unverified]` — stated from general knowledge, not checked here.
- `[open]` — a decision or a fact still to be established.

## Summary

| Area                                                        | `Bun.` lines found | Real code uses | Blockers | Needs a shim | Trivial | Test-only |
| ----------------------------------------------------------- | ------------------ | -------------- | -------- | ------------ | ------- | --------- |
| Shipped package source (`packages/*/src`, non-spec)         | 105                | 95             | 12       | 82           | 1       | 0         |
| Release scripts (`scripts/*.ts`, non-spec)                  | 51                 | 51             | 0        | 0            | 0       | 0         |
| Examples (runnable apps)                                    | 21                 | 20             | 0        | 0            | 20      | 0         |
| `bin/` entrypoints                                          | 2                  | 2              | 0        | 0            | 2       | 0         |
| Tests (`*.spec.ts`, `*.e2e-spec.ts`, fixtures, guard tests) | 735                | 735            | 0        | 0            | 0       | 735       |
| **Total**                                                   | **914**            | **903**        | **12**   | **82**       | **23**  | **735**   |

The 105 shipped-source lines include 12 doc-comment mentions (listed in
[Doc-comment mentions](#doc-comment-mentions)), so 93 real `Bun.` uses plus 2
`from "bun"` imports make the 95 real code uses. The 51 script lines are dev
tooling, not shipped code; they are classified in
[Release scripts](#release-scripts-dev-tooling) rather than by severity, because no
release script has to run on Node for `platform-node` to work.

The headline for `platform-node` is narrow: **12 blockers, 11 of them in the
request path** (auth, the Hono/H3 listeners and file responses, the Elysia
compiler preload) and 1 in the CLI build plugin. The other 82 shipped-source uses
are mechanical shims, and 77 of those 82 are CLI/schematics tooling that can stay
Bun-only until someone decides the CLI itself must run on Node.

By package, shipped source breaks down as:

| Package                                          | Real uses | Blockers | Needs a shim | Trivial |
| ------------------------------------------------ | --------- | -------- | ------------ | ------- |
| `@aponiajs/cli`                                  | 77        | 1        | 75           | 1       |
| `@aponiajs/platform-hono`                        | 3         | 3        | 0            | 0       |
| `@aponiajs/platform-h3`                          | 3         | 3        | 0            | 0       |
| `@aponiajs/platform-elysia`                      | 3         | 3        | 0            | 0       |
| `@aponiajs/view`                                 | 3         | 0        | 3            | 0       |
| `@aponiajs/auth`                                 | 2         | 2        | 0            | 0       |
| `@aponiajs/devtools`                             | 2         | 0        | 2            | 0       |
| `@aponiajs/schematics`                           | 2         | 0        | 2            | 0       |
| `@aponiajs/common`, `@aponiajs/core`, all others | 0         | 0        | 0            | 0       |

`@aponiajs/common` and `@aponiajs/core` call no Bun API at all [verified]. The only
Bun traces in `core` are two doc comments and the field name `bunRoutes` on
`StaticDispatchTable` (see [Naming debt](#naming-debt-bunroutes)).

## What gates platform-node: the 12 blockers

### 1. Password hashing — `Bun.password` [verified]

| File:line                                                  | API                   | What it does                                                                                                                                                                            | Node equivalent / abstraction needed                                                                                                                                                                                                               |
| ---------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/auth/src/password/password-hasher.service.ts:8`  | `Bun.password.hash`   | Hashes a password. No algorithm options are passed, so Bun's default applies: argon2id, `m=65536, t=2, p=1`, 32-byte salt, 32-byte tag [verified from a hash produced on this machine]. | A `PasswordHasher` abstraction backed on Node by `node:crypto` argon2id (added in Node v24.7.0) plus a small PHC-string codec: encode the salt, parameters, and tag into `$argon2id$v=19$m=...,t=...,p=...$salt$tag`, and parse it back on verify. |
| `packages/auth/src/password/password-hasher.service.ts:14` | `Bun.password.verify` | Verifies a candidate against a stored self-describing hash string; Bun auto-detects argon2id or bcrypt from the string.                                                                 | Parse the PHC string, re-derive with `node:crypto` argon2id, compare with `crypto.timingSafeEqual`.                                                                                                                                                |

Why this is a blocker rather than a shim: Node's argon2 API returns a raw derived
key, not a self-describing string, so the PHC codec and the verify path are new
security-sensitive code that needs review — and the package guide states
"Password hashing uses Bun. Never implement a password KDF by hand." The KDF
itself would stay in the standard library; only the PHC codec is custom code.

Two facts narrow the work [verified]:

- Node v24.22.1's `crypto.argon2Sync('argon2id', { message, nonce, parallelism, tagLength, memory, passes, type })` reproduces a Bun-issued
  argon2id tag byte-for-byte with the same salt and parameters, so hashes Bun
  already issued remain verifiable on Node — no password reset migration is
  implied by the switch.
- The code never passes `algorithm: "bcrypt"`, so every hash this code creates is
  argon2id. But `verify` accepts any stored hash, including a bcrypt one created
  elsewhere; Node's standard library has no bcrypt, so bcrypt-mode verification
  would need a maintained library or an explicit refusal. Whether any bcrypt
  hash exists in the wild for an AponiaJS application is [open].

The Node floor matters here: `node:crypto` argon2 needs Node v24.7.0 or later
[verified from the Node.js documentation]. If `platform-node` targets Node 22 LTS,
argon2 is unavailable in the standard library and a maintained argon2/bcrypt
library becomes a dependency instead. The repository declares no Node `engines`
floor [verified — no `engines` field in the root `package.json`], so the floor is
[open].

### 2. The listeners — `Bun.serve` [verified]

| File:line                                          | API         | What it does                                                                                                                                                                                                                         | Node equivalent / abstraction needed                                                                                                                                                                                                                                    |
| -------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/platform-hono/src/host/hono-host.ts:228` | `Bun.serve` | Starts the HTTP listener: binds the port, serves `fetch`, registers `staticRoutes` through Bun's `routes` option, and wires the Hono Bun adapter's WebSocket upgrade. Returns the `Bun.serve` object; `close` calls `server.stop()`. | `node:http` server in `@aponiajs/platform-node` (P0-1 in the plan). The `getHttpServer()` contract must return the Node `http.Server` instead of the `Bun.serve` object, and `@Ip()` must read the peer address from the socket, not from `Bun.serve` (plan section 7). |
| `packages/platform-h3/src/host/h3-host.ts:266`     | `Bun.serve` | Same shape for H3: binds the port, serves `fetch`, registers `staticRoutes`, and upgrades WebSocket gateways through crossws.                                                                                                        | Same `node:http` listener. The crossws upgrade path needs the Node `ws` upgrade wiring the plan names (P0-1 edge case (a)).                                                                                                                                             |

Both calls cast `Bun.serve` through `unknown` first, so TypeScript does not see
the Bun type — but the call is real and unconditional: `listen()` on either
platform cannot run on Node today. The platform guides already state this
plainly ("`listen` is Bun's server. The runtime this repository targets is Bun; a
listener outside it is not emulated."). `platform-elysia` has no direct
`Bun.serve` call [verified]: its `listen` calls Elysia's own `.listen()`
(`packages/platform-elysia/src/application/aponia-elysia-application.ts:402`), and
whatever server Elysia binds under the hood is Elysia's concern, not AponiaJS's
direct Bun use.

### 3. Files as response bodies — `Bun.file` in the request path [verified]

`Bun.file` returns a `Blob` with a detected content type, `exists()`,
`lastModified`, and lazy streaming; the runtime serves the body and handles range
requests. A `node:fs` read returns bytes only — the replacement must also supply
the content type, the last-modified stamp, and range support, or those behaviors
change silently.

| File:line                                                  | API        | What it does                                                                                                                            | Node equivalent / abstraction needed                                                                                                       |
| ---------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/platform-elysia/src/routing/static-assets.ts:29` | `Bun.file` | Opens the matched static file inside the `onRequest` hook and hands `{ body, exists, lastModified }` to the shared `answerStaticAsset`. | An fs-backed file handle: `fs.createReadStream` (or `readFile`) plus a content-type lookup, `stat` for `lastModified`, and range handling. |
| `packages/platform-hono/src/host/hono-host.ts:206`         | `Bun.file` | Same static-asset handle inside `mountStaticAssets`.                                                                                    | Same fs-backed handle.                                                                                                                     |
| `packages/platform-h3/src/host/h3-host.ts:241`             | `Bun.file` | Same static-asset handle inside `mountStaticAssets`.                                                                                    | Same fs-backed handle.                                                                                                                     |
| `packages/platform-hono/src/routing/download-file.ts:35`   | `Bun.file` | `new Response(Bun.file(path))` — the download body; `Bun.file` supplies the content type and the runtime handles the body and ranges.   | An fs stream wrapped in a `Response` with an explicit `content-type` and range support.                                                    |
| `packages/platform-h3/src/routing/download-file.ts:35`     | `Bun.file` | Identical to the Hono download.                                                                                                         | Same fs stream replacement.                                                                                                                |

Note the asymmetry [verified]: Elysia's `downloadFile` uses Elysia's own `file()`
(`packages/platform-elysia/src/routing/download-file.ts`), so the Elysia download
path has no direct Bun call — only its static-asset mount does. Node's standard
library ships no MIME-type table [claimed-but-unverified], so the content-type
half needs either a small maintained table or a dependency; that choice is
[open].

### 4. The Elysia compiler preload — `plugin` from `"bun"` [verified]

| File:line                                              | API                            | What it does                                                                                                      | Node equivalent / abstraction needed                                                                                   |
| ------------------------------------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `packages/platform-elysia/src/compiler/register.ts:2`  | `import { plugin } from "bun"` | Imports Bun's plugin-registration function.                                                                       | None exists. Bun's plugin API has no Node counterpart.                                                                 |
| `packages/platform-elysia/src/compiler/register.ts:22` | `Bun.file(args.path).text()`   | Inside the plugin's `onLoad` hook, reads a `.module.ts` / `.controller.ts` source file for in-memory compilation. | `node:fs/promises` readFile — but only inside a plugin hook that cannot exist on Node, so it is blocked with the hook. |

The module self-registers at import time (`void plugin(...)`) and is published as
the `@aponiajs/platform-elysia/register` subpath [verified from
`packages/platform-elysia/vite.config.ts`], which generated applications preload
through `bunfig.toml` (`preload = ["@aponiajs/platform-elysia/register"]`
[verified in `packages/cli/templates/application/bunfig.toml`]). On Node there is
no preload hook that can install a Bun plugin, so the in-memory JIT compilation
path is Bun-only until a Node-side equivalent is designed. Whether
`platform-elysia` on Node falls back to decorated lowering when the preload is
absent is [open] — the audit did not trace the compiler's fallback.

### 5. The build plugin — `Bun.BunPlugin` [verified]

| File:line                                            | API                    | What it does                                                                                                                                           | Node equivalent / abstraction needed                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/cli/src/bundler/aponia-build-plugin.ts:50` | `Bun.BunPlugin` (type) | Return type of `buildPlugin()`. The plugin registers an `onStart` hook that regenerates invokers and descriptors before the bundler resolves anything. | None. The plugin only exists to be registered with `Bun.build` (the doc comment shows the `Bun.build({ plugins: [buildPlugin()] })` script). `Bun.build` itself is never called in shipped source — the two `Bun.build` mentions in this file are doc comments. A Node build integration would be a new feature, not a port. |

The plugin is opt-in and `aponia build` remains the way to generate without
bundling, so this blocks only the "generate during bundle" workflow on Node, not
the build itself.

## Naming debt: `bunRoutes`

`@aponiajs/core` calls no Bun API, but its `StaticDispatchTable` interface names
a Bun concept in a neutral package [verified]:

- `packages/core/src/routing/static-dispatch.ts:14-18` — the field is
  `bunRoutes: Readonly<Record<string, Response | ((request: Request) => Response | Promise<Response>)>>`, described as "Pre-built handlers keyed by path for `Bun.serve({ routes })` registration."
- `packages/core/src/application/bootstrap.ts:516` — the boot passes
  `this.#staticDispatch?.bunRoutes` to the host's `listen`.

On Node, `platform-node` cannot pass this table to `Bun.serve`, so the field
either needs a neutral name and a per-platform dispatch, or a Node-side
equivalent. The name is the debt; the dispatch design is [open]. The two
`Bun.serve` mentions in `core` are doc comments only (see
[Doc-comment mentions](#doc-comment-mentions)).

## Full shipped-source inventory

Every real `Bun.` use and every `from "bun"` import in shipped package source,
grouped by package. Each row was read in context [verified]. The Node column
names the standard-library call the shim would use; all of them were checked on
Node v24.22.1 [verified] except where the row says otherwise.

### `@aponiajs/cli` — 77 items (1 blocker, 75 needs a shim, 1 trivial)

The CLI is Bun-first by design (see `packages/cli/AGENTS.md`: "`aponia new` is
Bun-first"). These uses gate `platform-node` only if the CLI itself must run on
Node; they do not gate serving an application on Node. `Bun.file` reads below are
build-time reads of project sources, manifests, and templates — never request
traffic.

| File:line                                          | API                       | What it does                                                                                              | Node equivalent                                                                                                                                                                                                                          | Severity     |
| -------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `src/bundler/aponia-build-plugin.ts:50`            | `Bun.BunPlugin` (type)    | Return type of `buildPlugin()`; see [blocker 5](#5-the-build-plugin--bunbunplugin-verified).              | None — see blocker 5.                                                                                                                                                                                                                    | Blocker      |
| `src/commands/info.ts:98`                          | `Bun.version`             | Reports the Bun version in `aponia info`.                                                                 | `process.version` plus a runtime probe; on Node the field reports the Node version instead.                                                                                                                                              | Trivial      |
| `src/agent/init-agent.ts:120`                      | `Bun.file`                | Reads an existing agent guide file before merging the marker block.                                       | `node:fs/promises` `readFile`.                                                                                                                                                                                                           | Needs a shim |
| `src/agent/init-agent.ts:133`                      | `Bun.write`               | Writes the merged guide file.                                                                             | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/commands/dev-server.ts:128`                   | `Bun.spawn`               | Spawns `["bun", "--watch", entry]` for `aponia dev`.                                                      | `node:child_process` `spawn`; the spawned command becomes a Node dev runner decision.                                                                                                                                                    | Needs a shim |
| `src/commands/info.ts:126`                         | `Bun.file`                | Reads a project manifest/config JSON for `aponia info`.                                                   | `readFile` + `JSON.parse`.                                                                                                                                                                                                               | Needs a shim |
| `src/commands/info.ts:154`                         | `Bun.spawnSync`           | `git rev-parse --abbrev-ref HEAD`.                                                                        | `spawnSync`.                                                                                                                                                                                                                             | Needs a shim |
| `src/commands/info.ts:155`                         | `Bun.spawnSync`           | `git rev-parse --short HEAD`.                                                                             | `spawnSync`.                                                                                                                                                                                                                             | Needs a shim |
| `src/commands/run-cli.ts:154`                      | `Bun.spawnSync`           | Runs `bun run build` during `library publish`.                                                            | `spawnSync`.                                                                                                                                                                                                                             | Needs a shim |
| `src/commands/run-cli.ts:163`                      | `Bun.spawnSync`           | Runs `npm pack --dry-run`.                                                                                | `spawnSync`.                                                                                                                                                                                                                             | Needs a shim |
| `src/commands/run-cli.ts:179`                      | `Bun.spawnSync`           | Runs `npm publish --access public` (with `--tag` when given).                                             | `spawnSync`.                                                                                                                                                                                                                             | Needs a shim |
| `src/commands/run-cli.ts:348`                      | `Bun.spawn`               | Runs a workspace script command (`run` subcommand).                                                       | `spawn`.                                                                                                                                                                                                                                 | Needs a shim |
| `src/commands/run-cli.ts:364`                      | `Bun.file`                | Reads a workspace `package.json` to check for a `build` script.                                           | `readFile` + `JSON.parse`.                                                                                                                                                                                                               | Needs a shim |
| `src/commands/run-cli.ts:383`                      | `Bun.file`                | Reads the project configuration file.                                                                     | `readFile` + `JSON.parse`.                                                                                                                                                                                                               | Needs a shim |
| `src/commands/run-cli.ts:421`                      | `Bun.write`               | Writes a generated file from `aponia add`.                                                                | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/commands/run-cli.ts:427`                      | `Bun.spawn`               | Runs `bun install` after `aponia add`.                                                                    | `spawn`.                                                                                                                                                                                                                                 | Needs a shim |
| `src/commands/start-server.ts:52`                  | `Bun.spawn`               | Spawns the configured exec (default `"bun"`) with the entry file for `aponia start`.                      | `spawn`.                                                                                                                                                                                                                                 | Needs a shim |
| `src/commands/start-server.ts:80`                  | `Bun.file`                | Reads the start configuration file.                                                                       | `readFile` + `JSON.parse`.                                                                                                                                                                                                               | Needs a shim |
| `src/compiler/compiler-engine.ts:335`              | `Bun.file`                | Reads each project source file for the safety engine.                                                     | `readFile`.                                                                                                                                                                                                                              | Needs a shim |
| `src/compiler/compiler-watch.ts:54`                | `Bun.Glob`                | Builds ignore matchers from the ignore list.                                                              | `node:fs` `glob` (verified on Node v24.22.1) or a matcher over the same patterns.                                                                                                                                                        | Needs a shim |
| `src/compiler/compiler-watch.ts:70`                | `Bun.file`                | Reads a changed file on watch flush.                                                                      | `readFile`.                                                                                                                                                                                                                              | Needs a shim |
| `src/generation/build-project-analysis.ts:63`      | `Bun.file`                | Reads controller sources for route analysis.                                                              | `readFile`.                                                                                                                                                                                                                              | Needs a shim |
| `src/generation/build-project-analysis.ts:102`     | `Bun.resolveSync`         | Resolves `elysia/package.json` from the project root to read the installed Elysia version.                | `createRequire().resolve`. Note: Node's resolver has no global-install-cache fallback, which is the desired behavior here — the CLI guide documents that `Bun.resolveSync` can answer from Bun's global cache with an unrelated release. | Needs a shim |
| `src/generation/build-project-analysis.ts:103`     | `Bun.file`                | Reads the resolved Elysia manifest JSON.                                                                  | `readFile` + `JSON.parse`.                                                                                                                                                                                                               | Needs a shim |
| `src/generation/cli-configuration.ts:68`           | `Bun.file`                | Probes for `aponia-cli.json`.                                                                             | `fs` `exists` / `access`.                                                                                                                                                                                                                | Needs a shim |
| `src/generation/cli-configuration.ts:69`           | `Bun.file`                | Probes for legacy `aponia.json`.                                                                          | `exists` / `access`.                                                                                                                                                                                                                     | Needs a shim |
| `src/generation/cli-configuration.ts:285`          | `Bun.BunFile` (type)      | Type of the file handle `readJsonObject` takes.                                                           | The shim's file-handle type.                                                                                                                                                                                                             | Needs a shim |
| `src/generation/file-scanner.ts:22`                | `Bun.Glob`                | Builds ignore matchers for the file scan.                                                                 | `node:fs` `glob` or a matcher.                                                                                                                                                                                                           | Needs a shim |
| `src/generation/file-scanner.ts:26`                | `Bun.Glob`                | Scans the project for source files.                                                                       | `node:fs` `glob`.                                                                                                                                                                                                                        | Needs a shim |
| `src/generation/file-writer.ts:40`                 | `Bun.write`               | Writes a generated file.                                                                                  | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/generation/generated-source-formatter.ts:128` | `Bun.file`                | Probes whether the project installed `vite-plus` itself.                                                  | `exists` / `access`.                                                                                                                                                                                                                     | Needs a shim |
| `src/generation/generated-source-formatter.ts:147` | `Bun.resolveSync`         | Resolves the project's formatter module for import.                                                       | `createRequire().resolve` + `pathToFileURL` import (already used at the call site).                                                                                                                                                      | Needs a shim |
| `src/generation/invoker-generator.ts:105`          | `Bun.file`                | `CREATE` vs `UPDATE` decision for the invoker module (exists check).                                      | `exists` / `access`.                                                                                                                                                                                                                     | Needs a shim |
| `src/generation/invoker-generator.ts:109`          | `Bun.file`                | Same decision for the descriptor module.                                                                  | `exists` / `access`.                                                                                                                                                                                                                     | Needs a shim |
| `src/generation/mcp-generator.ts:52`               | `Bun.file`                | Reads the root module to register the MCP feature.                                                        | `readFile`.                                                                                                                                                                                                                              | Needs a shim |
| `src/generation/mcp-generator.ts:69`               | `Bun.write`               | Writes the updated root module.                                                                           | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/generation/mcp-generator.ts:134`              | `Bun.file`                | Probes a candidate `package.json` for dependency updates.                                                 | `exists` / `access`.                                                                                                                                                                                                                     | Needs a shim |
| `src/generation/mcp-generator.ts:146`              | `Bun.write`               | Writes the updated `package.json`.                                                                        | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/generation/project-generator.ts:100`          | `Bun.file`                | Reads a starter template file.                                                                            | `readFile`.                                                                                                                                                                                                                              | Needs a shim |
| `src/generation/project-generator.ts:106`          | `Bun.write`               | Writes the rendered starter file.                                                                         | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/generation/project-generator.ts:122`          | `Bun.spawn`               | Runs `git init` for `aponia new`.                                                                         | `spawn`.                                                                                                                                                                                                                                 | Needs a shim |
| `src/generation/project-generator.ts:132`          | `Bun.spawn`               | Runs `<packageManager> install` for `aponia new`.                                                         | `spawn`.                                                                                                                                                                                                                                 | Needs a shim |
| `src/generation/schematic-collection.ts:49`        | `Bun.file`                | Reads a collection's `collection.json`.                                                                   | `readFile` + `JSON.parse`.                                                                                                                                                                                                               | Needs a shim |
| `src/generation/schematic-collection.ts:84`        | `Bun.resolveSync`         | Resolves a factory/schema specifier from a collection root.                                               | `createRequire().resolve`.                                                                                                                                                                                                               | Needs a shim |
| `src/generation/schematic-collection.ts:139`       | `Bun.file`                | Checks a schematic factory file exists.                                                                   | `exists` / `access`.                                                                                                                                                                                                                     | Needs a shim |
| `src/generation/schematic-collection.ts:232`       | `Bun.file`                | Checks a schematic schema file exists.                                                                    | `exists` / `access`.                                                                                                                                                                                                                     | Needs a shim |
| `src/generation/schematic-collection.ts:237`       | `Bun.file`                | Reads a schematic schema JSON.                                                                            | `readFile` + `JSON.parse`.                                                                                                                                                                                                               | Needs a shim |
| `src/generation/schematic-generator.ts:194`        | `Bun.file`                | Reads a module file for registration.                                                                     | `readFile`.                                                                                                                                                                                                                              | Needs a shim |
| `src/generation/schematic-generator.ts:318`        | `Bun.file`                | Probes the project `package.json`.                                                                        | `exists` / `access`.                                                                                                                                                                                                                     | Needs a shim |
| `src/generation/schematic-generator.ts:330`        | `Bun.file`                | Probes the project `tsconfig.json`.                                                                       | `exists` / `access`.                                                                                                                                                                                                                     | Needs a shim |
| `src/generation/upgrade-generator.ts:32`           | `Bun.file`                | Probes the project `package.json` for `upgrade`.                                                          | `exists` / `access`.                                                                                                                                                                                                                     | Needs a shim |
| `src/generation/upgrade-generator.ts:49`           | `Bun.write`               | Writes the updated manifest.                                                                              | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/generation/upgrade-generator.ts:53`           | `Bun.spawn`               | Runs `bun install` after `upgrade`.                                                                       | `spawn`.                                                                                                                                                                                                                                 | Needs a shim |
| `src/generation/workspace-application.ts:3`        | `import { $ } from "bun"` | Imports Bun's shell helper; the only use is `$.escape` (line 350) when rewriting a `package.json` script. | A small shell-escaping helper.                                                                                                                                                                                                           | Needs a shim |
| `src/generation/workspace-application.ts:175`      | `Bun.file`                | Reads a `tsconfig.json` while moving an application.                                                      | `readFile`.                                                                                                                                                                                                                              | Needs a shim |
| `src/generation/workspace-application.ts:176`      | `Bun.write`               | Writes a `tsconfig.json`.                                                                                 | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/generation/workspace-application.ts:183`      | `Bun.write`               | Writes a `tsconfig.json`.                                                                                 | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/generation/workspace-application.ts:302`      | `Bun.Glob`                | Scans files to move when generating a second application.                                                 | `node:fs` `glob`.                                                                                                                                                                                                                        | Needs a shim |
| `src/generation/workspace-application.ts:305`      | `Bun.file`                | Reads a file while checking relative imports for the move.                                                | `readFile`.                                                                                                                                                                                                                              | Needs a shim |
| `src/generation/workspace-application.ts:475`      | `Bun.file`                | Reads a file's content (and mode) for copying.                                                            | `readFile` + `stat`.                                                                                                                                                                                                                     | Needs a shim |
| `src/generation/workspace-generators.ts:59`        | `Bun.spawn`               | Runs `bun install` after generating a standalone package.                                                 | `spawn`.                                                                                                                                                                                                                                 | Needs a shim |
| `src/generation/workspace-generators.ts:527`       | `Bun.file`                | Reads the root manifest.                                                                                  | `readFile` + `JSON.parse`.                                                                                                                                                                                                               | Needs a shim |
| `src/generation/workspace-generators.ts:541`       | `Bun.write`               | Writes the root manifest (workspace entries).                                                             | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/generation/workspace-generators.ts:547`       | `Bun.file`                | Reads `aponia-cli.json`.                                                                                  | `readFile` + `JSON.parse`.                                                                                                                                                                                                               | Needs a shim |
| `src/generation/workspace-generators.ts:579`       | `Bun.write`               | Writes `aponia-cli.json`.                                                                                 | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/generation/workspace-generators.ts:594`       | `Bun.file`                | Reads `tsconfig.json`.                                                                                    | `readFile` + `JSON.parse`.                                                                                                                                                                                                               | Needs a shim |
| `src/generation/workspace-generators.ts:604`       | `Bun.write`               | Writes `tsconfig.json`.                                                                                   | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/generation/workspace-generators.ts:618`       | `Bun.file`                | Reads the target application manifest.                                                                    | `readFile` + `JSON.parse`.                                                                                                                                                                                                               | Needs a shim |
| `src/generation/workspace-generators.ts:627`       | `Bun.write`               | Writes the target manifest.                                                                               | `writeFile`.                                                                                                                                                                                                                             | Needs a shim |
| `src/generation/workspace-generators.ts:638`       | `Bun.spawn`               | Runs `bun install` after generating a library/plugin.                                                     | `spawn`.                                                                                                                                                                                                                                 | Needs a shim |
| `src/library/check-library.ts:54`                  | `Bun.file`                | Probes `src/index.ts` for `aponia library check`.                                                         | `exists` / `access`.                                                                                                                                                                                                                     | Needs a shim |
| `src/library/check-library.ts:62`                  | `Bun.file`                | Probes a required file's existence.                                                                       | `exists` / `access`.                                                                                                                                                                                                                     | Needs a shim |
| `src/library/check-library.ts:84`                  | `Bun.file`                | Reads a manifest/label JSON for the check.                                                                | `readFile` + `JSON.parse`.                                                                                                                                                                                                               | Needs a shim |
| `src/library/check-library.ts:307`                 | `Bun.Glob`                | Collects `src/**/*.ts` for the source-neutrality check.                                                   | `node:fs` `glob`.                                                                                                                                                                                                                        | Needs a shim |
| `src/library/check-library.ts:311`                 | `Bun.file`                | Reads each source for the neutrality check.                                                               | `readFile`.                                                                                                                                                                                                                              | Needs a shim |
| `src/library/check-library.ts:343`                 | `Bun.Glob`                | Collects `src/**/*.ts` for the runtime-import check.                                                      | `node:fs` `glob`.                                                                                                                                                                                                                        | Needs a shim |
| `src/library/check-library.ts:347`                 | `Bun.file`                | Reads each source for the runtime-import check.                                                           | `readFile`.                                                                                                                                                                                                                              | Needs a shim |

Two CLI design notes, both [verified] from `packages/cli/AGENTS.md`:

- File discovery deliberately uses `Bun.Glob`, not a maintained glob package:
  "`fast-glob` reached this package only through `micromatch` and `braces`, and
  the innermost of the two carries a high-severity advisory with no published
  fix — so the scan stays but the dependency goes." A Node shim must not
  reintroduce that dependency; `node:fs` `glob` (checked on Node v24.22.1) is
  the replacement, with its Node 22 availability [open].
- `Bun.spawn` calls that spawn `"bun"` (`run-cli.ts:154,427`,
  `upgrade-generator.ts:53`, `workspace-generators.ts:59,638`;
  `dev-server.ts:128` and `start-server.ts:52` reach `"bun"` through a
  default/fallback — `devCommand()` line 18 and the `exec ?? … ?? "bun"`
  fallback line 30 — not a literal on the spawn line) hard-code the
  Bun toolchain into generated-project workflows. A Node-running CLI would need
  to spawn the project's own package manager and runner instead — a small
  behavior decision per call site, not just a `spawn` swap.

### `@aponiajs/platform-hono`, `@aponiajs/platform-h3`, `@aponiajs/platform-elysia`, `@aponiajs/auth`

All 11 uses in these four packages are blockers; see
[What gates platform-node](#what-gates-platform-node-the-12-blockers) for the
detail. Summarized here for the inventory:

| Package           | File:line                                    | API                             | Severity |
| ----------------- | -------------------------------------------- | ------------------------------- | -------- |
| `platform-hono`   | `src/host/hono-host.ts:206`                  | `Bun.file` (static assets)      | Blocker  |
| `platform-hono`   | `src/host/hono-host.ts:228`                  | `Bun.serve` (listener)          | Blocker  |
| `platform-hono`   | `src/routing/download-file.ts:35`            | `Bun.file` (download body)      | Blocker  |
| `platform-h3`     | `src/host/h3-host.ts:241`                    | `Bun.file` (static assets)      | Blocker  |
| `platform-h3`     | `src/host/h3-host.ts:266`                    | `Bun.serve` (listener)          | Blocker  |
| `platform-h3`     | `src/routing/download-file.ts:35`            | `Bun.file` (download body)      | Blocker  |
| `platform-elysia` | `src/compiler/register.ts:2`                 | `import { plugin } from "bun"`  | Blocker  |
| `platform-elysia` | `src/compiler/register.ts:22`                | `Bun.file` (onLoad source read) | Blocker  |
| `platform-elysia` | `src/routing/static-assets.ts:29`            | `Bun.file` (static assets)      | Blocker  |
| `auth`            | `src/password/password-hasher.service.ts:8`  | `Bun.password.hash`             | Blocker  |
| `auth`            | `src/password/password-hasher.service.ts:14` | `Bun.password.verify`           | Blocker  |

### `@aponiajs/view` — 3 items (needs a shim)

| File:line                              | API        | What it does                                                                   | Node equivalent                | Severity     |
| -------------------------------------- | ---------- | ------------------------------------------------------------------------------ | ------------------------------ | ------------ |
| `src/engines/blade-view-engine.ts:416` | `Bun.file` | Loads a Blade template source (`.text()`), cached when enabled.                | `node:fs/promises` `readFile`. | Needs a shim |
| `src/engines/blade-view-engine.ts:426` | `Bun.file` | Probes candidate template paths (`.exists()`).                                 | `fs` `access`.                 | Needs a shim |
| `src/engines/html-view-engine.ts:26`   | `Bun.file` | Loads an HTML template, or treats the string as a literal when no file exists. | `readFile` + `access`.         | Needs a shim |

These run in the request path (a controller renders a view), so they are runtime
shims, not tooling — but each is a one-call `readFile` swap once a filesystem
abstraction exists.

### `@aponiajs/devtools` — 2 items (needs a shim)

| File:line                           | API        | What it does                                                       | Node equivalent   | Severity     |
| ----------------------------------- | ---------- | ------------------------------------------------------------------ | ----------------- | ------------ |
| `src/source/source.resolver.ts:24`  | `Bun.file` | Reads a project source file for the `/__devtools/source` endpoint. | `readFile`.       | Needs a shim |
| `src/source/source.resolver.ts:133` | `Bun.Glob` | Discovers `src/**/*.ts` for source lookup.                         | `node:fs` `glob`. | Needs a shim |

Both run inside the application process (the devtools surface is served by the
running application), so they are runtime shims. The `Bun.env` mention at
`src/module/devtools.module.ts:78` is a JSDoc example only, not code.

### `@aponiajs/schematics` — 2 items (needs a shim)

| File:line                          | API        | What it does                            | Node equivalent            | Severity     |
| ---------------------------------- | ---------- | --------------------------------------- | -------------------------- | ------------ |
| `src/lib/collection.ts:9`          | `Bun.file` | Reads a collection's `collection.json`. | `readFile` + `JSON.parse`. | Needs a shim |
| `src/lib/schematic.factory.ts:119` | `Bun.file` | Reads a template file for rendering.    | `readFile`.                | Needs a shim |

## Doc-comment mentions

Twelve lines mention a Bun API in a comment or doc example but call nothing.
They are not counted as uses, but they are listed so a later reader does not
re-audit them as missing [verified by reading each line in context]:

| File:line                                                       | Mention           | What it is                                                              |
| --------------------------------------------------------------- | ----------------- | ----------------------------------------------------------------------- |
| `packages/cli/src/bundler/aponia-build-plugin.ts:16,23`         | `Bun.build`       | Doc example showing registration in a `Bun.build` script.               |
| `packages/cli/src/generation/file-scanner.ts:8`                 | `Bun.Glob`        | Comment explaining why the scan uses `Bun.Glob` instead of `fast-glob`. |
| `packages/cli/src/generation/generated-source-formatter.ts:120` | `Bun.resolveSync` | Comment warning about the global-install-cache fallback.                |
| `packages/core/src/application/bootstrap.ts:301`                | `Bun.serve`       | Doc comment: Hono/H3 hosts return the `Bun.serve` object.               |
| `packages/core/src/routing/static-dispatch.ts:14`               | `Bun.serve`       | Doc comment on the `bunRoutes` field.                                   |
| `packages/devtools/src/module/devtools.module.ts:78`            | `Bun.env`         | JSDoc usage example.                                                    |
| `packages/platform-elysia/src/routing/download-file.ts:14`      | `Bun.file`        | Doc comment (the code uses Elysia's `file()`).                          |
| `packages/platform-h3/src/routing/download-file.ts:8,12`        | `Bun.file`        | Doc comments (the code calls `Bun.file` at line 35 — counted above).    |
| `packages/platform-hono/src/routing/download-file.ts:8,12`      | `Bun.file`        | Doc comments (the code calls `Bun.file` at line 35 — counted above).    |
| `examples/files/src/static-assets.ts:16`                        | `Bun.serve`       | Comment in the files example.                                           |

## Release scripts (dev tooling)

51 non-spec `Bun.` lines in `scripts/*.ts` [verified]. These scripts run under
`bun run` in CI and on a maintainer's machine; none of them ships in a package,
and none has to run on Node for `platform-node` to work. They are listed so the
list is complete, not because they gate anything.

| File                                 | Lines | APIs used                           | What they do                                                                                                                                                     |
| ------------------------------------ | ----- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/update-elysia-version.ts`   | 8     | `Bun.file`, `Bun.write`, `Bun.Glob` | Reads/writes manifests and docs to sync the pinned Elysia version.                                                                                               |
| `scripts/nest-layout-codemod.ts`     | 7     | `Bun.file`, `Bun.write`             | Reads and rewrites sources for the Nest-layout codemod.                                                                                                          |
| `scripts/verify-release.ts`          | 6     | `Bun.file`, `Bun.env`, `Bun.semver` | Release gate: reads manifests, compares versions with `Bun.semver.order` (the repo already depends on the `semver` package, so `semver.compare` is the drop-in). |
| `scripts/canary-version.ts`          | 5     | `Bun.file`, `Bun.argv`, `Bun.env`   | Stamps canary versions; reads `GITHUB_SHA` / `GITHUB_OUTPUT`.                                                                                                    |
| `scripts/verify-packaging.ts`        | 4     | `Bun.file`, `Bun.spawn`             | Runs publint/attw over packed tarballs.                                                                                                                          |
| `scripts/sync-version-references.ts` | 3     | `Bun.file`, `Bun.write`             | Syncs version references in the lockfile.                                                                                                                        |
| `scripts/sbom.ts`                    | 3     | `Bun.file`, `Bun.write`             | Writes the CycloneDX SBOM from `bun.lock`.                                                                                                                       |
| `scripts/distribution-tag.ts`        | 3     | `Bun.file`, `Bun.argv`, `Bun.env`   | Derives the npm channel; reads `GITHUB_OUTPUT`.                                                                                                                  |
| `scripts/coverage-gate.ts`           | 3     | `Bun.file`                          | Reads LCOV for the coverage floor.                                                                                                                               |
| `scripts/build-api-reference.ts`     | 3     | `Bun.file`, `Bun.write`             | Writes the generated API reference.                                                                                                                              |
| `scripts/release-branch.ts`          | 2     | `Bun.argv`, `Bun.env`               | Maps release branches to tags; reads `GITHUB_REF_NAME`.                                                                                                          |
| `scripts/build-docs-site.ts`         | 2     | `Bun.file`                          | Builds the static docs site.                                                                                                                                     |
| `scripts/public-api.ts`              | 1     | `Bun.file`                          | Reads/writes the frozen public-API snapshot.                                                                                                                     |
| `scripts/packages.ts`                | 1     | `Bun.file`                          | Reads the workspace package list.                                                                                                                                |

API totals across those 51 lines: `Bun.file` 27, `Bun.write` 7, `Bun.env` 7,
`Bun.Glob` 4, `Bun.argv` 3, `Bun.spawn` 2, `Bun.spawnSync` 2, `Bun.semver` 1
(53 mentions on 51 lines — two lines carry two mentions). Every one of them has
a direct Node equivalent (`readFile`/`writeFile`, `process.env`/`process.argv`,
`node:fs` `glob`, `spawn`/`spawnSync`, `semver.compare`); the only reason they
are not classified "trivial" or "needs a shim" is that no one has asked the
release scripts to run on Node, and doing so is out of scope for this audit.

Adjacent portability note [verified on Node v24.22.1]: the scripts guard their
entrypoints with `if (import.meta.main)`, which works on Node 24
(`typeof import.meta.main` is `boolean` there). Whether it works on Node 22 is
[open].

## Examples (runnable apps)

20 real uses, all `Bun.env`, all trivial [verified]:

| Files                                                                                                                                                          | API                                                                                  | What it does                                                | Node equivalent | Severity |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------- | --------------- | -------- |
| `examples/*/src/main.ts` (17 files), `examples/mcp/src/api-key.guard.ts`, `examples/reference/src/infrastructure.ts`, `examples/devtools/src/main.ts` (2 uses) | `Bun.env.PORT`, `Bun.env.JWT_SECRET`, `Bun.env.MCP_TOKEN`, `Bun.env.ENABLE_DEVTOOLS` | Reads the port and dev secrets for the example entrypoints. | `process.env`.  | Trivial  |

Every example entrypoint reads its port this way, so all 17 runnable examples
would fail to read `PORT` on Node only in the trivial sense — one identifier
swap each. No example calls `Bun.serve`, `Bun.file`, or any other Bun API in
its own source [verified]. (`examples/files/src/static-assets.ts:16` is the
comment listed above.)

## `bin/` entrypoints

| File:line                                       | API        | What it does                             | Node equivalent          | Severity |
| ----------------------------------------------- | ---------- | ---------------------------------------- | ------------------------ | -------- |
| `packages/cli/bin/aponia.ts:5`                  | `Bun.argv` | `runCli(Bun.argv.slice(2))`.             | `process.argv.slice(2)`. | Trivial  |
| `packages/create-aponia/bin/create-aponia.ts:5` | `Bun.argv` | `runCli(["new", ...Bun.argv.slice(2)])`. | `process.argv.slice(2)`. | Trivial  |

## Test-only inventory

735 `Bun.` lines live in tests [verified]. They do not gate applications, but
they do gate the test suite itself running on Node: every package's test script
is `"test": "bun test"` (40 of 40 packages [verified]), so the Bun lane is the
only lane that runs them today. The Vite+ conformance lane runs on Node and must
not call `listen` (per the platform guides) — it does not use these APIs.

| Location                                                  | Lines | APIs (by count)                                                                                                                                                                                                                                   |
| --------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/*/src/**/*.spec.ts`                             | 513   | `Bun.file` 266, `Bun.write` 173, `Bun.sleep` 42, `Bun.spawn` 14, `Bun.spawnSync` 7, `Bun.Glob` 5, `Bun.serve` 2, `Bun.env` 2, `Bun.build` 2                                                                                                       |
| `packages/*/test/` (e2e-spec, fixtures, entrypoint specs) | 26    | `Bun.file` 13, `Bun.env` 4, `Bun.sleep` 3, `Bun.spawn` 2, `Bun.write` 2, `Bun.serve` 1, `Bun.argv` 1                                                                                                                                              |
| `scripts/*.spec.ts` (guard tests)                         | 194   | Mostly `Bun.file`/`Bun.write` reads of docs and manifests, plus `Bun.Glob`, `Bun.env`, `Bun.argv`, `Bun.semver`, `Bun.Transpiler` (1 use, `scripts/source-layout.spec.ts:346` — Bun's TypeScript transpiler, used to parse sources in the guard). |
| `examples/*/test/*.e2e-spec.ts`                           | 2     | `Bun.file` (fixture setup).                                                                                                                                                                                                                       |

Three test-only uses deserve a callout because they are not file I/O:

- `Bun.serve` holds a live server inside a test in three places [verified]:
  `packages/platform-elysia/src/platform.spec.ts:473`,
  `packages/terminus/src/terminus.spec.ts:119`, and
  `packages/cli/test/generated-application.e2e-spec.ts:477`. On a Node test
  runner these need a Node test server instead.
- `Bun.build` is really called in exactly one place in the whole repo:
  `packages/cli/src/build-plugin.spec.ts:126` — the test that exercises the
  build plugin. The plugin has no other caller [verified].
- `Bun.sleep` (42 uses in specs, 3 in `packages/*/test`) is the test timing
  primitive — waiting for a broker, a watch flush, or a lifecycle beat. On a
  Node runner it becomes a `setTimeout` promise. The files carrying the most
  are `packages/microservices/src/client/microservice-client-server.spec.ts`
  (8) and `packages/microservices/src/broker-mqtt.spec.ts` (8).

Two spec files also import types from `"bun"` (test-only, type-level):
`packages/cli/src/build-plugin.spec.ts:2` (`import type { BunPlugin }`) and
`packages/platform-elysia/src/modules/compiler-register.spec.ts:2`
(`import type { OnLoadArgs }`). Five guard specs import `{ Glob } from "bun"`.
The `Bun` global type itself comes from the root devDependency
`@types/bun: ^1.4.5` [verified in the root `package.json`].

## Toolchain findings

These are not `Bun.` call sites, but they decide how big the portability work
is [all verified]:

- **The test runner is Bun everywhere.** All 40 packages run `"test": "bun
  test"`, and `mise.toml` pins `bun = "1.4.5"`. Running the suite on Node needs
  a runner decision (the Vite+ lane already exists for conformance, but the
  513 spec lines are Bun-lane only).
- **The lockfile and scripts are Bun-first.** The root `package.json` scripts
  invoke `bun run`, `bunx`, and `bun test` throughout; `bun.lock` is the
  lockfile. None of that ships in a package, so it does not gate
  `platform-node`, but it means a contributor on Node cannot run the repo's own
  commands without Bun today.
- **No Node version floor is declared.** There is no `engines` field in the
  root `package.json`. The floor decides two things in this audit: whether
  `node:crypto` argon2 is available (needs Node v24.7.0+) and whether
  `node:fs` `glob` is available (present on Node v24.22.1; Node 22
  availability [claimed-but-unverified]).
- **The existing runtime-debt guard does not track Bun.**
  `scripts/plugin-standard.spec.ts` holds packages to account for importing a
  runtime — but its `runtimeImport` regex matches `elysia`, `hono`, `h3`, and
  `nitro` only, not `bun`. Bun use is therefore untracked debt today; this
  audit is the first list. `scripts/platform-independence.spec.ts` likewise
  guards platform-to-platform imports, not runtime APIs.

## How this compares with NestJS

NestJS behavior first, from the official NestJS documentation
([First steps](https://docs.nestjs.com/first-steps),
[HTTP adapters](https://docs.nestjs.com/http/performance)): NestJS is
platform-agnostic and runs on Node.js by default through an HTTP adapter —
Express by default, Fastify as a swap, and since v12.3 a `NodeAdapter` that runs
Nest directly on Node's `node:http` module, recommended for new applications
and planned as the default in v13. A NestJS application therefore has no
runtime lock-in to Bun or to any single server: the adapter is the seam, and
swapping it changes no controller or provider code.

AponiaJS diverges exactly where this audit's blockers sit: its Hono and H3
hosts call `Bun.serve` directly in `listen()`, its static-asset and download
paths return `Bun.file` blobs, its Elysia compiler hooks into Bun's plugin API,
and its password hashing is Bun's built-in. There is no adapter seam for the
runtime itself — the host is the runtime. `platform-node` is the work of
building that seam, and the 12 blockers above are its scope. The 82 shim items
do not change that comparison: most of them are CLI tooling that NestJS's own
CLI (`@nestjs/cli`) also keeps separate from the runtime.

## Open questions

1. **Node version floor for `platform-node`.** Undecided [open]. It decides
   whether `node:crypto` argon2 (Node ≥24.7) and `node:fs` `glob` are available
   in the standard library.
2. **PHC codec review for `Bun.password`.** The argon2 KDF itself would stay
   in `node:crypto`, but the PHC encode/parse and the bcrypt-mode answer need
   security review, and the package guide's "never implement a password KDF by
   hand" needs a ruling on whether a PHC codec counts [open].
3. **File-response semantics.** The `Bun.file` replacement needs a content-type
   source, `lastModified` from `stat`, and range support. Whether the MIME
   table is a small maintained table or a dependency is [open].
4. **Elysia compiler fallback.** Whether `platform-elysia` on Node falls back
   to decorated lowering when the Bun preload is absent is [open].
5. **`bunRoutes` dispatch on Node.** Whether the static dispatch table gets a
   neutral name, a per-platform dispatch, or a Node-side equivalent is [open].
6. **Build plugin on Node.** Whether a Node build integration (the counterpart
   to the `Bun.build` plugin) is in scope for v2 is [open].
7. **CLI on Node.** Whether the CLI itself must run on Node — which would
   activate the 77 CLI/schematics shim items — is a decision, not a finding
   [open]. Until it is decided, those items can stay Bun-only.
8. **`Bun.sleep` and the test runner.** Running the 513 spec lines on Node
   needs a runner decision; the Vite+ lane covers conformance only [open].

## Verification

- Re-ran every grep in [Method](#method) after writing this document; counts
  above match the base commit `cee68d3` [verified].
- Read each of the 95 shipped-source uses in context; the file:line values are
  from the base commit, not from memory [verified].
- Ran the Node equivalents on Node v24.22.1 and Bun 1.4.4 on this machine:
  `node:fs` `glob`/`globSync`, `node:child_process` `spawn`/`spawnSync`,
  `node:crypto` `scrypt`/`pbkdf2`/`argon2`/`timingSafeEqual`,
  `node:fs/promises` `readFile`/`writeFile`, `import.meta.main`
  (`typeof import.meta.main` is `boolean` on Node 24.22.1), and the
  argon2id cross-compatibility round-trip against a Bun-issued hash
  [verified].
- No runtime code was changed in this audit [verified — `git status` shows only
  `docs/reference/bun-api-audit.md` and `docs/reference/README.md`].
- This document is English only; scan with
  `rg -nP '[\x{0E00}-\x{0E7F}]' docs/reference/bun-api-audit.md` before
  committing [verified — no matches].
- Linked from the [Reference index](./README.md); run
  `bun test scripts/docs-index.spec.ts scripts/docs-links.spec.ts` to verify
  reachability and links.

## Related pages

- [Reference index](./README.md)
- [Benchmarks](./benchmarks.md) — the Phase 0 baseline this audit accompanies.
- [Feature status](./feature-status.md) — per-package implementation evidence.
- [Stability and the public API](./stability.md)
