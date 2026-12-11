# @aponiajs/terminus — Agent Guide

Read the [repository guide](../../AGENTS.md) first. This file covers only what is
specific to this package.

## What this package owns

Nest-compatible Terminus health checks (`TerminusModule`, `HealthCheckService`,
`@HealthCheck()`, `HealthIndicatorService`, `HealthIndicator`,
`HttpHealthIndicator`, `MemoryHealthIndicator`, `DiskHealthIndicator`).

`HealthCheckService` owns the shutdown state: it flips checks to
`"shutting_down"` when `beforeApplicationShutdown` begins and delays that
hook only for `SIGTERM`, by `gracefulShutdownTimeoutMs` (default `0`).
