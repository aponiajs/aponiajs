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

Return to the [reference index](./README.md).
