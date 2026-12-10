# Benchmarks

Use this page to read what the request-path benchmark measures, what the last
recorded run showed, and how to run it. It covers AponiaJS against itself
between releases, not against another framework: a number that moves is
attributable to this repository.

## What the benchmark measures

`bun run bench` boots a real application and measures ten cases from
[`scripts/benchmark.ts`](../../scripts/benchmark.ts). Seven cases call
`application.handle` in process on Elysia; three cases fetch the same plain
route over a real socket, one per platform.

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
a re-run on a pinned machine, as the plan requires. The driver used for this
comparison is not committed to the repository; it mirrors
`scripts/benchmark.ts` and boots the same module on Hono with the flag off
and on.

Return to the [reference index](./README.md).
