# Build

Use these guides when you need to organize an AponiaJS application, share a dependency across features, or add behavior to the request lifecycle. For a first application, follow the [learning path](../learn/README.md).

## When to read what

| Page                                                  | Use it to                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [Architecture and style](./architecture-and-style.md) | Decide where a feature belongs, how to name its files, and which framework package owns a change. |
| [Dependency injection](./dependency-injection.md)     | Register a provider, share it across module boundaries, or diagnose a failed lookup.              |
| [Configuration](./configuration.md)                   | Validate environment values at startup and make the result available to services.                 |
| [Lifecycle](./lifecycle.md)                           | Initialize resources, close them in order, and report readiness and liveness.                     |
| [Request context](./request-context.md)               | Carry a request identifier or other request-local data through asynchronous work.                 |
| [Execution enhancers](./enhancers.md)                 | Run guards, interceptors, filters, pipes, or middleware around a handler.                         |
| [Single-pass pipeline](./single-pass-pipeline.md)     | Run the v2 pipeline with guard-before-decode and the `interceptBefore` short-circuit.             |
| [Logging](./logging.md)                               | Configure the logger and identify where a startup or request failure was reported.                |
| [Testing an application](./testing.md)                | Send a request to a booted application and replace dependencies in tests.                         |
| [Compiler invariants](./invariants.md)                | Limit access to temporary resources, coordinate shared state, or enforce valid state transitions. |
| [Files](./files.md)                                   | Accept an upload, return a named download, or serve static assets.                                |
| [Views and HTML templates](./views.md)                | Render HTML with Blade layouts, sections, components, props, and shared data.                     |
| [Migrating from NestJS](./migrating-from-nest.md)     | Move one feature at a time and check differences in boot, validation, and tooling.                |

## Start here

Start with [Architecture and style](./architecture-and-style.md) to place a feature and [Dependency injection](./dependency-injection.md) to connect it to the rest of the application. For the platform choice and deployment adapters, see [HTTP platforms and delivery adapters](../platforms/adapters.md).

Return to the [documentation index](../README.md).
