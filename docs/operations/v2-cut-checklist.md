# v2.0.0 cut checklist

Each criterion from the v2 plan (section 10.7) with its status and the
evidence for it. A criterion is met only when the evidence says so; a
partial criterion names exactly what is missing. Nothing here is a
release signal on its own: the checklist is the record the release
decision reads.

## Criteria

| Criterion                                                                                                                                                    | Status      | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 0 baseline has numbers for every case, and the post-rewrite benchmark passes every criterion on the same machine                                       | Not met     | The baseline exists in `docs/reference/benchmarks.md`, and the benchmark gate runs in CI (`benchmark` job, `.github/workflows/ci.yml`). The cold-start improvement is not decided: no descriptor/invoker-mode comparison exists, and the gate fails on a machine that is not the runner class with no regression. The re-record procedure is in `scripts/record-baseline.ts`.                                                                                                                                             |
| AOT covers ≥95% of the routes in `examples/reference` (including `forRoot()`); `strictCodegen: true` passes on every example                                 | Not met     | `strictCodegen` passes on 13 of 24 examples (`scripts/check-examples-strict-codegen.ts`). The global `strictCodegen` default was evaluated, not flipped: flipping it fails 782 tests with 1 error across 154 spec files, against 4,040 tests at baseline, and 1,036 boot call sites would need the option set explicitly.                                                                                                                                                                                                 |
| The parity table has a complete column for every adapter with no unspecified gap                                                                             | Not met     | Remaining adapters after Wave 3: Deno, Cloudflare Workers, Vercel/Netlify, Azure/GCP, and standalone WebSocket.                                                                                                                                                                                                                                                                                                                                                                                                           |
| The benchmark gate and `publint`/`attw` are in CI and passing; no second hardcoded package list remains                                                      | Partial     | The benchmark gate is in CI and `publint`/`attw` run in CI (`bun run verify:packaging`, `.github/workflows/ci.yml`). `release:dry-run` no longer carries a hardcoded list: `scripts/pack.ts` reads the single package list. The publish and canary workflows still carry their own hardcoded pack and alias lists, guarded by `scripts/ci-workflows.spec.ts`; consolidating them is out of scope for this wave. The benchmark gate's verdict is a release signal only when the baseline header names the CI runner class. |
| No Critical/High fail-open vulnerability remains                                                                                                             | Partial     | Guard falsy rejection, GraphQL through the guard chain, and the `ValidationPipe` throw were fixed in Wave 1. Still open: D-17 introspection and GraphiQL off in production, and GraphQL interceptors/filters not reaching the endpoint.                                                                                                                                                                                                                                                                                   |
| The migration guide, `aponia upgrade` codemod, and `compat` package cover every breaking change; tests for both paths pass                                   | Partial     | The migration guide (`./migrating-to-v2.md`) and the `aponia upgrade --to 2` codemod cover all eight breaking changes, with tests. `@aponiajs/compat` is not done: it needs the alpha.0 breaking-change commit, and D-13 mandates no alias for the compiler name. The codemod and the guide cover the mapping in the meantime.                                                                                                                                                                                            |
| At least 1 design partner runs the new kernel on real work                                                                                                   | Not met     | D-18 is a hard gate before v2.0.0 and is out of scope for this wave. No design partner has run the kernel on real work.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `release/1.x` has been cut from `v1.0.3`; `release.yml`, `releasing.md`, and `support.md` match the real `tanya` branch                                      | Not met     | `release.yml` triggers on `tanya`. The `release/1.x` branch has not been cut, and `releasing.md` and `distribution-tag.ts` have not been updated to match. Cutting the branch needs the `v1.0.3` tag checked first (`git ls-remote --tags origin`).                                                                                                                                                                                                                                                                       |
| The prerelease channels are passed in order: alpha → beta → rc → stable, each with sign-off; never cut stable directly from `tanya` without going through rc | Not started | No prerelease has been cut yet. The channel mapping is in `docs/operations/releasing.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## The strictCodegen evaluation

The global `strictCodegen` default was evaluated by flipping it
temporarily, running the full Bun lane, and reverting. The flip fails
782 tests with 1 error, against a baseline of 4,040 passing tests, across
154 spec files; the dominant failure is `UNSAFE_CODE_GENERATION` (772
mentions in the log). The flip was reverted: the default is unchanged in
v2. The count of boot sites is 1,036 call sites (`AponiaFactory.create`
and `createApplicationContext`) in `packages/`, `examples/`, `scripts/`,
and `tools/`. The full log is `~/workspace/aponiajs-v2-w4-strictcodegen-flip.log`.

## What this checklist does not claim

It does not claim a cold-start improvement measured on this machine, and
it does not claim the benchmark ratios: this machine cannot decide
ratios. It does not claim `@aponiajs/compat` exists. It does not claim
the design-partner gate is met.

## Verification

```bash
bun test scripts/check-examples-strict-codegen.ts
```

- [Migrating to v2](./migrating-to-v2.md)
- [Releasing npm packages](./releasing.md)
