# Observability defaults

Every application ships with the same observability surface switched on in
development and switched off where it would leak information in production.
This page states the defaults, the production rules, and the choices the
framework made on your behalf. It does not cover logging configuration or
alerting rules; those belong to the deployment.

## The defaults

| Surface               | Default                                                       | What it serves                                                     |
| --------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------ |
| OpenAPI document      | On, unless `NODE_ENV` is `"production"`                       | `GET /openapi` (HTML index) and `GET /openapi/json` (the document) |
| Prometheus metrics    | On, when `MetricsModule` is imported                          | `GET /metrics` (Prometheus text)                                   |
| OpenTelemetry tracing | On, when `OpenTelemetryModule` is imported                    | One server span per HTTP request, through the OpenTelemetry API    |
| Health probes         | Off, until `health: true` is passed to `AponiaFactory.create` | `GET /health/live` and `GET /health/ready`                         |

The defaults are wired in `examples/basic`, so a new application starts with
all four surfaces on. The health probes are the exception that proves the
rule: they are on only because `examples/basic/src/main.ts` passes
`health: true` to `AponiaFactory.create`; copying `app.module.ts` alone
leaves them off. [Basic example](../../examples/basic/src/app.module.ts)

## OpenAPI: the document is on, the metadata is yours

`OpenApiModule.forRoot({ configuration: OpenApiConfig })` serves the document
at `/openapi/json`. The document's `title` and `version` come from the
configuration the application declares; the framework never invents them.
An application that has not declared its metadata has no document to serve,
so there is no zero-import default for OpenAPI — the one-line registration
with a declared configuration is the default.

The `enabled` option controls serving only:

```ts
// Served in every environment, including production.
OpenApiModule.forRoot({ configuration: OpenApiConfig, enabled: true });

// Never served.
OpenApiModule.forRoot({ configuration: OpenApiConfig, enabled: false });
```

When `enabled` is omitted, the document is served unless `NODE_ENV` is
`"production"`. Serving the application's API shape in production is an
explicit opt-in, not a default. A disabled registration still provides and
exports the configuration, so the application reads its own metadata back;
it registers no hook and serves no document. [OpenAPI](./openapi.md)

## Metrics: on, and protected where it matters

`MetricsModule.forRoot()` serves Prometheus text at `/metrics` and records
every request's method, route, status, and duration. The endpoint is on by
default because a scraper needs it in every environment, including
production. Protect it in production with the module's `authorize` option,
or turn the endpoint off with `exposeEndpoint: false` and read the counters
through `MetricsService` instead. The counters keep recording either way.

## Tracing: a span per request, collected only when you export

`OpenTelemetryModule.forRoot()` wraps every HTTP request in a server span
and propagates incoming W3C trace context. The spans are created through
the OpenTelemetry API only: without an SDK and exporter registered by the
application, the tracer is a no-op and the spans are dropped. That is the
conservative default — tracing costs nothing until the application chooses
where its traces go. `traceHttp: false` turns the per-request span off;
`ignorePaths` excludes paths such as the health probes.

## Health: off until the factory is told

`AponiaFactory.create(AppModule, { health: true })` mounts `/health/live`
and `/health/ready`. The probes are off by default because they are a
deployment contract: a load balancer or orchestrator that scrapes them
decides what "ready" means for the deployment, and the application declares
that by passing the option. `TerminusModule.forRoot()` provides the
`HealthCheckService` and indicators the probes read; the module alone mounts
no endpoint.

## What stays open

Devtools inspection does not see routes mounted by native plugins: the
`/routes` endpoint reads the boot record, and a route mounted directly on
the platform's application outside the graph is not in that record. That is
the documented degradation of the devtools endpoint on every platform, and
reading the native route table per platform is a later step, not part of
these defaults. [Devtools](./devtools.md)

## Verification

```bash
bun test ./examples/basic/test/observability.e2e-spec.ts
```

- [OpenAPI](./openapi.md)
- [Package README: openapi](../../packages/openapi/README.md)
- [Package: metrics](../../packages/metrics)
- [Package: opentelemetry](../../packages/opentelemetry)
- [Package README: terminus](../../packages/terminus/README.md)
