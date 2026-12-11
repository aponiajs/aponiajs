# Benchmarks

Use this page to read what the request-path benchmark measures, what the last
recorded run showed, and how to run it. It covers AponiaJS against itself
between releases, not against another framework: a number that moves is
attributable to this repository.

## What the benchmark measures

`bun run bench` boots a real application and measures ten cases from
[`scripts/benchmark.ts`](../../scripts/benchmark.ts). Seven cases call
`application.handle` in process on Elysia; three cases fetch the same plain
route over a real socket, one per platform. `bun run scripts/benchmark.ts
--compare` compares the old pipeline against the single-pass pipeline on
Hono in one process, with rounds interleaved per case and a control case
that runs identical code in both modes. `bun run scripts/cold-start.ts`
measures process start to a successful `listen` by spawning a fresh
process per sample. `bun run scripts/benchmark-gate.ts` runs the ten cases
and fails when any case measures slower than the baseline below by more
than 10%.

| Case                                   | What it isolates                                                                        |
| -------------------------------------- | --------------------------------------------------------------------------------------- |
| `container.get (singleton)`            | Resolving one singleton from the container, with no HTTP work.                          |
| `GET /bench/plain (guard + JSON)`      | Routing a `GET` through the global guard and JSON serialization.                        |
| `POST /bench/validated (body schema)`  | Body validation against a declared schema.                                              |
| `POST /bench/piped (application pipe)` | The global pipe transforming the request body.                                          |
| `GET /bench/denied (guard rejects)`    | A guard refusing with `403` before the handler runs.                                    |
| `GET /bench/boom (handler throws)`     | A handler throwing into the default Problem Details mapping (`500`).                    |
| `GET /bench/intercepted (interceptor)` | An interceptor's `interceptBefore` and `interceptAfter` running around the handler.     |
| `GET /bench/plain over HTTP (Elysia)`  | A `fetch` round trip to the plain route on Elysia, including the socket and the client. |
| `GET /bench/plain over HTTP (Hono)`    | The same round trip on Hono.                                                            |
| `GET /bench/plain over HTTP (H3)`      | The same round trip on H3.                                                              |

Each case runs 100 warmup iterations, then 2,000 measured iterations. The
soak (`bun run scripts/benchmark.ts --soak`) is separate: it holds 16
concurrent requests for 10 seconds and reports throughput with p50/p99
latency. No case measures cold start, and no case compares against another
framework.

## Baseline

Recorded 2026-12-09 on the maintainer's workstation with Bun 1.4.4, workspace
version 1.0.3, 2,000 iterations per case. These numbers are a baseline for
regression comparison, not a performance claim: re-run the benchmark on the
machine you compare against.

| Case                                   | ops/s   |
| -------------------------------------- | ------- |
| `container.get (singleton)`            | 737,648 |
| `GET /bench/plain (guard + JSON)`      | 175,374 |
| `POST /bench/validated (body schema)`  | 35,986  |
| `POST /bench/piped (application pipe)` | 120,671 |
| `GET /bench/denied (guard rejects)`    | 235,556 |
| `GET /bench/boom (handler throws)`     | 72,604  |
| `GET /bench/intercepted (interceptor)` | 41,334  |
| `GET /bench/plain over HTTP (Elysia)`  | 16,683  |
| `GET /bench/plain over HTTP (Hono)`    | 14,941  |
| `GET /bench/plain over HTTP (H3)`      | 14,626  |

Read the numbers relatively. The denial case is faster than the plain case
because the guard short-circuits before the handler runs; the interceptor
case is slower than the plain case because both interceptor halves run around
the handler; the over-HTTP cases are an order of magnitude slower than the
in-process cases because they cross a socket and a real HTTP client.

## How to run it

```bash
bun run bench
bun run scripts/benchmark.ts --soak
bun run scripts/benchmark.ts --compare
bun run scripts/cold-start.ts
bun run scripts/cold-start.ts --rounds 5 --json
bun run scripts/benchmark-gate.ts
bun run scripts/record-baseline.ts --runner-class ubuntu-latest --write
bun run scripts/check-examples-strict-codegen.ts
```

`scripts/benchmark.spec.ts` pins the case list (ten results), the failure-path
statuses (`403` for the denied route, `500` for the throwing handler), and that
each listen case answers `200` over a real socket on its platform. A new case
means updating that spec and this page's table and baseline in the same
change. [Benchmark script](../../scripts/benchmark.ts) · [Benchmark guard](../../scripts/benchmark.spec.ts)

## Single-pass pipeline (Wave 3, 2026-12-10)

The single-pass pipeline (`singlePassPipeline: true`) was measured on Hono
against the old pipeline on the same process, with the same module and the
same seven in-process cases as the table above. The Elysia platform ignores
the option, so its numbers below are the old kernel on this machine, for
reference only.

### Same-machine Elysia run (old kernel)

Run 2026-12-10 on this machine with Bun 1.4.4, 2,000 iterations per case.
The HTTP cases run far below the recorded baseline (plain `21,304` vs
`175,374`), while `container.get` matches it (`829,339` vs `737,648`), which
is the first sign the machine below, not the code, sets the ceiling.

| Case                                   | ops/s   |
| -------------------------------------- | ------- |
| `container.get (singleton)`            | 829,339 |
| `GET /bench/plain (guard + JSON)`      | 21,304  |
| `POST /bench/validated (body schema)`  | 11,115  |
| `POST /bench/piped (application pipe)` | 17,568  |
| `GET /bench/denied (guard rejects)`    | 21,031  |
| `GET /bench/boom (handler throws)`     | 19,732  |
| `GET /bench/intercepted (interceptor)` | 22,196  |
| `GET /bench/plain over HTTP (Elysia)`  | 6,500   |
| `GET /bench/plain over HTTP (Hono)`    | 9,164   |
| `GET /bench/plain over HTTP (H3)`      | 5,164   |

### Hono old vs new, same process (inconclusive on this machine)

Five alternating 5,000-iteration micro-rounds per mode per case, GC forced
between rounds, Bun 1.4.4. Medians with the full range across the five rounds:

| Case                                   | Old median |            Old range | New median |            New range | New/old |
| -------------------------------------- | ---------: | -------------------: | ---------: | -------------------: | ------: |
| `container.get (singleton)`            | 14,344,609 | 2,732,500–16,205,197 | 15,878,460 | 1,922,898–16,445,908 |   1.11x |
| `GET /bench/plain (guard + JSON)`      |     74,313 |       46,975–336,121 |     52,004 |        47,269–61,453 |   0.70x |
| `POST /bench/validated (body schema)`  |     42,570 |        17,468–47,383 |     27,953 |        25,350–47,210 |   0.66x |
| `POST /bench/piped (application pipe)` |     29,914 |        25,492–42,277 |     26,306 |        16,491–46,530 |   0.88x |
| `GET /bench/denied (guard rejects)`    |    151,936 |       47,929–231,843 |     61,246 |       51,949–260,995 |   0.40x |
| `GET /bench/boom (handler throws)`     |     47,438 |        27,701–52,680 |     58,187 |       41,978–153,089 |   1.23x |
| `GET /bench/intercepted (interceptor)` |    206,088 |       56,614–284,009 |     58,694 |        54,011–74,117 |   0.28x |

Do not read the ratios as pipeline measurements. The control case proves it:
`container.get` runs identical code in both modes, yet measured `1.11x` with
a `2,732,500–16,205,197` range — and a pure compute loop with no framework
code at all measured `50–362` Mops/s across ten samples in one process on
this machine. The VM's shared CPU varies throughput several-fold between
rounds, which exceeds any pipeline effect, and earlier runs of the same
driver gave opposite ratios for the same cases (`denied` measured `0.95x`,
`4.59x`, `0.17x`, `1.55x`, `4.91x`, and `0.40x` across six runs). The one repeatable
observation is that the new pipeline's ranges were tighter than the old
pipeline's on `plain` and `intercepted` (fewer promise allocations per
request), but that is an observation, not a measured speedup.

The "no case slower than the old kernel" bar therefore stays open: it needs
a re-run on a pinned machine, as the plan requires. The comparison driver
is now committed as `runInterleavedComparison` in
[`scripts/benchmark.ts`](../../scripts/benchmark.ts) (run it with
`bun run scripts/benchmark.ts --compare`); the two Wave 3 comparison runs
below used it, with the same module on Hono with the flag off and on.

## Cold-start baseline (Wave 3, 2026-12-10)

This is the first published cold-start baseline. The ≥50% cold-start
target in the plan is a proposal until a baseline exists; this section is
that baseline, and the target is judged against it, not before it.

`bun run scripts/cold-start.ts` spawns `scripts/cold-start-app.ts` as a
fresh Bun process, which boots the same one-route module the listen cases
measure and prints `READY <port>` when `listen` resolves. Two times are
recorded per spawn: process start to `READY` (boot), and process start to
the first HTTP `200` on the plain route. Five spawns per platform and
mode; the table reports medians with the full min–max range.

Machine: Bun 1.4.4 on Linux x64, AMD EPYC 9D25, 4 CPUs, shared-CPU VM.
Two runs, same machine, same day:

| Platform and mode | Run 1 boot median (ms) | Run 1 boot range (ms) | Run 2 boot median (ms) | Run 2 boot range (ms) |
| ----------------- | ---------------------: | --------------------: | ---------------------: | --------------------: |
| Elysia decorated  |                  266.2 |           253.7–298.6 |                  277.9 |           269.0–367.5 |
| Hono decorated    |                  264.9 |           243.6–287.4 |                  260.2 |           257.3–324.5 |
| Hono single-pass  |                  264.6 |           249.3–270.5 |                  270.7 |           245.6–311.1 |
| H3 decorated      |                  278.0 |           240.9–353.7 |                  277.4 |           244.9–325.0 |
| H3 single-pass    |                  249.0 |           232.2–279.0 |                  339.9 |           246.2–391.1 |

First-response medians track boot within ~20 ms on every mode (run 1:
Elysia 283.8 ms, Hono decorated 269.6 ms, Hono single-pass 271.8 ms, H3
decorated 290.5 ms, H3 single-pass 255.5 ms), so the table above carries
the boot numbers and the first response adds no separate signal on this
module.

What the baseline says, and what it does not:

- The single-pass flag does not move cold start on this module: Hono
  measured 264.9 ms decorated vs 264.6 ms single-pass in run 1 and 260.2
  ms vs 270.7 ms in run 2, with ranges that overlap fully. That is the
  expected result — the flag changes the request pipeline, not the boot
  work — and the H3 single-pass median moving from 249.0 ms to 339.9 ms
  between runs shows the medians themselves move ~35% on this machine.
  The single-pass-vs-decorated cold-start verdict is therefore [open]:
  this cell cannot decide it.
- The ≥50% target is judged against decorated vs descriptor/invoker mode,
  not against the flag: the win, if any, comes from loading generated
  descriptors instead of reading decorators at boot. That comparison is
  [open] until the codegen track lands and a descriptor-mode spawn can be
  measured on the same machine. Do not cite the flag comparison as the
  target comparison.
- Boot on this module is dominated by runtime startup and module loading
  (~250 ms), not by the framework: the module has one route and no
  guards, pipes, or schemas. A larger application (for example
  `examples/reference`) will show a larger framework share; measuring it
  is follow-up work, not part of this baseline.

## Interleaved old-vs-new on Hono (Wave 3, 2026-12-10)

`bun run scripts/benchmark.ts --compare` boots the benchmark module on
Hono twice — old pipeline and `singlePassPipeline: true` — in one
process, and measures the seven in-process cases in five alternating
rounds of 2,000 iterations, swapping which mode goes first each round.
Medians with the full range across the five rounds; `new/old` is the
ratio of medians. The control is a pure compute loop with no framework
code, measured identically in both modes.

Run 1, Bun 1.4.4, same machine as the cold-start baseline:

| Case                                   | Old median |            Old range | New median |            New range | New/old |
| -------------------------------------- | ---------: | -------------------: | ---------: | -------------------: | ------: |
| `container.get (singleton)`            | 14,690,328 | 4,139,544–16,726,744 | 12,423,055 | 8,203,244–16,571,244 |   0.85x |
| `GET /bench/plain (guard + JSON)`      |    426,211 |      195,281–507,348 |    342,803 |      296,016–456,799 |   0.80x |
| `POST /bench/validated (body schema)`  |     85,505 |        33,441–89,039 |     85,260 |       49,485–105,463 |   1.00x |
| `POST /bench/piped (application pipe)` |     91,784 |       36,577–101,388 |     86,244 |       77,136–100,467 |   0.94x |
| `GET /bench/denied (guard rejects)`    |    232,114 |      187,822–277,002 |    194,892 |       42,412–251,847 |   0.84x |
| `GET /bench/boom (handler throws)`     |    128,547 |       66,693–161,446 |    134,186 |       54,832–153,664 |   1.04x |
| `GET /bench/intercepted (interceptor)` |    226,568 |      104,598–297,585 |    335,357 |      193,685–362,039 |   1.48x |
| `control (pure compute loop)`          |  1,477,409 |    562,746–1,528,897 |  1,502,259 |  1,424,077–1,521,639 |   1.02x |

Run 2, same command, same machine, minutes later:

| Case                                   | Old median |            Old range | New median |            New range | New/old |
| -------------------------------------- | ---------: | -------------------: | ---------: | -------------------: | ------: |
| `container.get (singleton)`            | 11,997,600 | 4,766,899–16,774,442 | 10,822,687 | 9,104,151–16,767,411 |   0.90x |
| `GET /bench/plain (guard + JSON)`      |    364,442 |      108,132–575,970 |    317,101 |      240,858–469,465 |   0.87x |
| `POST /bench/validated (body schema)`  |     70,133 |        34,875–97,275 |     67,203 |       30,386–109,621 |   0.96x |
| `POST /bench/piped (application pipe)` |     83,085 |       63,371–102,282 |     78,535 |       72,843–112,136 |   0.95x |
| `GET /bench/denied (guard rejects)`    |    193,851 |       57,435–300,857 |    206,660 |      126,909–255,041 |   1.07x |
| `GET /bench/boom (handler throws)`     |    145,795 |       73,311–160,332 |    129,604 |      107,181–150,389 |   0.89x |
| `GET /bench/intercepted (interceptor)` |    237,405 |      201,055–319,783 |    346,889 |       66,220–392,298 |   1.46x |
| `control (pure compute loop)`          |  1,473,604 |    564,952–1,556,302 |  1,465,127 |    645,971–1,534,087 |   0.99x |

Do not read the ratios as pipeline measurements. The identical-code
`container.get` case measured 0.85x and 0.90x, the control loop's own
range spans 2.7x inside one mode, and `denied` and `boom` flipped sign
between the two runs (0.84x → 1.07x and 1.04x → 0.89x). Every case's
ratio sits inside the spread the identical-code controls demonstrate, so
the verdict on every case is [open]: this cell cannot decide whether the
new pipeline is faster, slower, or the same. The one repeatable
observation is that `intercepted` measured ~1.46x in both runs — but its
ranges overlap the old mode's in both runs, so it is an observation worth
re-testing on a pinned machine, not a measured speedup.

## Benchmark table vs the recorded baseline (Wave 3, 2026-12-10)

Three back-to-back runs of `bun run scripts/benchmark.ts` (2,000
iterations per case) on this machine, medians with the full range across
the three runs, against the baseline recorded on the maintainer's
workstation:

| Case                                   | Baseline ops/s | Median ops/s |         Range ops/s | Median/baseline |
| -------------------------------------- | -------------: | -----------: | ------------------: | --------------: |
| `container.get (singleton)`            |        737,648 |    3,346,457 | 1,710,697–3,956,651 |           4.54x |
| `GET /bench/plain (guard + JSON)`      |        175,374 |      229,442 |     221,850–247,159 |           1.31x |
| `POST /bench/validated (body schema)`  |         35,986 |       65,065 |      56,557–119,579 |           1.81x |
| `POST /bench/piped (application pipe)` |        120,671 |      165,468 |      40,991–173,431 |           1.37x |
| `GET /bench/denied (guard rejects)`    |        235,556 |      251,865 |     250,519–279,374 |           1.07x |
| `GET /bench/boom (handler throws)`     |         72,604 |      135,386 |     109,137–147,871 |           1.86x |
| `GET /bench/intercepted (interceptor)` |         41,334 |       33,342 |       33,177–36,507 |           0.81x |
| `GET /bench/plain over HTTP (Elysia)`  |         16,683 |       18,078 |       16,739–19,113 |           1.08x |
| `GET /bench/plain over HTTP (Hono)`    |         14,941 |       18,428 |       18,200–18,915 |           1.23x |
| `GET /bench/plain over HTTP (H3)`      |         14,626 |       18,555 |       18,438–21,255 |           1.27x |

Do not read the last column as improvement: the baseline was recorded
on a different machine, and this machine's own spread across three
back-to-back runs reaches 4x on one case (`piped`: 40,991–173,431) and
2.3x on another (`container.get`: 1,710,697–3,956,651). The plan's
criteria — plain GET ≥2× v1, validated POST not slower than v1,
guard-reject no more than 20% slower than plain GET — need the same
machine for both sides, so every one of them stays [open] on this cell.
They are decided by the interleaved comparison above, which holds the
machine constant, and that comparison is itself [open] for the same
noise reason. Both need a pinned-machine re-run.

## Benchmark gate (local only)

The benchmark gate is local-only tooling: it does not run in CI. Run it
by hand with `bun run scripts/benchmark-gate.ts` on the machine the
baseline was recorded on. The gate runs the ten cases in three rounds,
takes the per-case median, parses the baseline from the `## Baseline`
table in this page — never a second list — and fails when any case
measures slower than baseline by more than 10%. The comparison is the
pure `compareBenchmarkResults` in `scripts/benchmark.ts`, covered by
`scripts/benchmark.spec.ts` with pass, fail, boundary, missing-case, and
unknown-case tests; the gate script itself is covered by
`scripts/benchmark-gate.spec.ts`, including a pass and a fail through the
real entry point.

The gate is proven to fail a slowed build: `scripts/benchmark-gate.spec.ts`
covers a fail through the real entry point, with a tiny real run against
an inflated baseline file failing with exit code 1. Two stronger runs were
observed by hand and are reported as observations, not as encoded proofs:

- Inflated baseline: the gate run against a copy of the baseline with
  every number doubled failed with exit code 1, naming 8 failing cases.
- Real slowdown: a temporary 2 ms sleep added to the plain `GET`
  handler made plain GET measure 477 ops/s (0.3% of baseline) and the
  gate failed with exit code 1; the sleep was reverted immediately after
  the run and is not in the repository.

One caveat, stated in the gate's own documentation: the baseline was
recorded on the maintainer's workstation, not on the machine running
the gate, and this machine measures several cases far above the
baseline. A gate that compares across machines can pass vacuously on a
fast machine and fail spuriously on a slow one. The median-of-three-rounds
dampens single-round noise but does not fix the cross-machine comparison;
re-record the baseline on the machine you run the gate on before treating
its verdict as a regression signal. The procedure for that is the
next section.

## Re-recording the baseline

The gate's verdict is a regression signal only when the baseline it reads
was recorded on the same machine the gate runs on. The `## Baseline`
section header names the runner class, the machine, the date, and the
Bun version of its recording; read that header before trusting a gate
result. A header that names a different machine means the gate is
comparing across machines and its verdict is advisory only.

Re-record when the machine changes, when the Bun version changes, or
after a change that is expected to move the numbers (a kernel rewrite,
a new pipeline mode). The recording must run on the machine the gate
will run on — not on a developer workstation, and not on this
shared-CPU cell, whose throughput varies several-fold between runs.

```bash
bun run scripts/record-baseline.ts --runner-class ubuntu-latest --write
```

The script runs the ten benchmark cases in three rounds and records the
per-case median, then runs the cold-start harness (five spawns per
platform and mode) and appends a dated recording under
`## Cold-start baseline`, keeping the earlier recordings as history. It
rewrites the `## Baseline` section in place, stamped with the date, the
runner class, the machine, and the workspace version, in the exact table
shape the gate parses — so a re-record and a gate run cannot disagree
about what the numbers are. Without `--write` it is a dry run that
prints what it would record; `--write` without `--runner-class` fails,
so a recording can never be stamped with a runner class nobody stated.

Review the diff before committing it: the numbers are a regression
baseline for the machine they were recorded on, not a performance
claim, and a re-record on a different machine class is a different
baseline, not a faster or slower framework. Do not cite a re-recorded
number as an improvement over the previous baseline unless both were
recorded on the same machine class.

[Record baseline script](../../scripts/record-baseline.ts) · [Record baseline guard](../../scripts/record-baseline.spec.ts)

## Examples on the new path (Wave 3, 2026-12-10)

Six examples boot through the shared core bootstrap, which is the path
that honors `singlePassPipeline`, and all six now pass
`singlePassPipeline: true` in `src/main.ts` and in
`test/application.ts`: `eden-treaty-h3`, `eden-treaty-hono`, `h3`,
`hono`, `nitro`, and `node`. The eighteen Elysia examples do not take
the flag: Elysia's boot options do not list it, and the Elysia platform
ignores it until its adapter wires the pipeline. Their new path is
generated invokers from `aponia build`, which is the codegen track's
work, not this track's.

`bun run scripts/check-examples-strict-codegen.ts` boots every example
with `strictCodegen: true` and reports the result per example. On
2026-12-11, after the codegen track landed, all 26 of 26 examples pass.
The `mcp` example passes through the explicit
`allowDecoratedFallback: true` opt-in, because its `ALL /mcp` route is
created at runtime inside `@aponiajs/mcp` and has no application source
to generate an invoker for.

The table below is the earlier recording. On 2026-12-10, before the
codegen track landed, 3 of 24 passed and 21 failed with
`UNSAFE_CODE_GENERATION`:

| Example                | Platform | Result | First refused route         |
| ---------------------- | -------- | ------ | --------------------------- |
| `basic`                | Elysia   | FAIL   | `GET /greetings`            |
| `configuration`        | Elysia   | FAIL   | `GET /`                     |
| `dependency-injection` | Elysia   | FAIL   | `GET /settings`             |
| `descriptors`          | Elysia   | PASS   | — (declares no HTTP routes) |
| `devtools`             | Elysia   | FAIL   | `GET /greetings`            |
| `eden-treaty-h3`       | H3       | FAIL   | `GET /users`                |
| `eden-treaty-hono`     | Hono     | FAIL   | `GET /users`                |
| `eden-treaty`          | Elysia   | FAIL   | `GET /users`                |
| `files`                | Elysia   | FAIL   | `POST /files/single`        |
| `h3`                   | H3       | FAIL   | `GET /greetings/:name`      |
| `hono`                 | Hono     | FAIL   | `GET /greetings/:name`      |
| `lifecycle`            | Elysia   | FAIL   | `GET /lifecycle/record`     |
| `mcp`                  | Elysia   | FAIL   | `ALL /mcp`                  |
| `microservices`        | Elysia   | PASS   | — (declares no HTTP routes) |
| `multiple-routers`     | Elysia   | FAIL   | `POST /items`               |
| `mvc`                  | Elysia   | FAIL   | `GET /articles`             |
| `native-plugins`       | Elysia   | FAIL   | `GET /plugins`              |
| `nitro`                | H3       | FAIL   | `GET /nitro-api`            |
| `node`                 | Node     | FAIL   | `GET /greetings/:name`      |
| `reference`            | Elysia   | FAIL   | `POST /auth/login`          |
| `request-parameters`   | Elysia   | FAIL   | `POST /parameters/body`     |
| `serverless`           | Elysia   | FAIL   | `GET /hello`                |
| `validation`           | Elysia   | FAIL   | `POST /items`               |
| `websockets`           | Elysia   | PASS   | — (declares no HTTP routes) |

In that recording the three passes were vacuous, not victories:
`descriptors`, `microservices`, and `websockets` declare no HTTP
routes, so there was nothing for `strictCodegen` to refuse. Every routed
example failed because no generated invoker existed for its routes yet.
The codegen track has since landed, and the 2026-12-11 run above is the
verification that `strictCodegen: true` passes on every example.

Two Wave 3 criteria were re-verified on the merged state
(descriptor + pipeline branches merged into this worktree):

- AOT coverage on `examples/reference` is 5/5 routes (100%), asserted
  by `packages/cli/src/reference-aot-coverage.spec.ts` (2 pass).
- Zero `Reflect.getMetadata` calls in the hot path on the single-pass
  pipeline, asserted by
  `packages/core/src/routing/single-pass-pipeline.spec.ts` (the
  zero-metadata test passes).

Return to the [reference index](./README.md).
