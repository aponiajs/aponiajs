# AponiaJS Documentation

Learn how to build and run a TypeScript application on Bun. The first chapters introduce modules, providers, and controllers through HTTP examples. The guides and reference cover integrations, platforms, and deployment.

## First steps

Install Bun 1.4.5 or later, then generate and run an application.

```bash
bun add --global @aponiajs/cli
aponia new my-api
cd my-api
bun run dev
```

Send a request to `http://localhost:3000/` from another terminal. The starter responds with `Hello from my-api!`. Follow [Install and generate](./learn/02-install-and-generate.md) to see how the starter handles that request and how to add a feature.

## Reading order

1. Read the [Overview](./learn/01-overview.md) to see how the pieces of an AponiaJS application fit together.
2. Follow the [Learning path](./learn/README.md) from the starter through routing, validation, and testing.
3. Open a guide for the feature you are adding. Use the reference to check public exports, platform support, and release policy.

If you already maintain a NestJS application, start with [Migrating from NestJS](./build/migrating-from-nest.md).

## Categories

| Category                             | What you can do                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| [Learn](./learn/README.md)           | Build an application chapter by chapter                                              |
| [Build](./build/README.md)           | Organize modules, share dependencies, validate configuration, and test behavior      |
| [Platforms](./platforms/README.md)   | Choose an HTTP or delivery adapter, mount native plugins, or add a WebSocket gateway |
| [Services](./services/README.md)     | Add authentication, persistence, jobs, messaging, or an API protocol                 |
| [Tooling](./tooling/README.md)       | Generate applications and features, manage workspaces, or author a library           |
| [Operations](./operations/README.md) | Deploy and release an application or configure coding agents                         |
| [Reference](./reference/README.md)   | Look up package exports, compatibility, stability, and security boundaries           |
| [Agent](./agent/README.md)           | Read the framework manifest and check a library contract                             |

## Find the page by task

| Task                                                        | Start with                                                                                                                                                     |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Choose a platform or deployment adapter                     | [HTTP platforms and delivery adapters](./platforms/adapters.md), [Platform parity](./platforms/platform-parity.md)                                             |
| Confirm the Elysia version                                  | [Elysia compatibility](./platforms/elysia-compatibility.md)                                                                                                    |
| Add an HTTP endpoint and validate input                     | [Controllers and routes](./learn/05-controllers-and-routes.md), [Request parameters](./learn/06-request-parameters.md), [Validation](./learn/07-validation.md) |
| Share a provider across modules                             | [Modules](./learn/03-modules.md), [Dependency injection](./build/dependency-injection.md)                                                                      |
| Add a guard, interceptor, filter, or pipe                   | [Execution enhancers](./build/enhancers.md)                                                                                                                    |
| Handle file uploads or render HTML                          | [Files](./build/files.md), [Views and HTML templates](./build/views.md)                                                                                        |
| Use request-local state or enforce lifetimes                | [Request context](./build/request-context.md), [Safety invariants](./build/invariants.md)                                                                      |
| Test a route without opening a port                         | [Testing](./build/testing.md)                                                                                                                                  |
| Serve WebSocket messages or share route types with a client | [WebSocket gateways](./platforms/websockets.md), [Eden Treaty](./platforms/eden-treaty.md)                                                                     |
| Use an Elysia plugin                                        | [Native Elysia plugins](./platforms/native-plugins.md)                                                                                                         |
| Authenticate users or review request security               | [Authentication](./services/auth.md), [Threat model](./reference/threat-model.md)                                                                              |
| Store data or run background work                           | [Database](./services/database.md), [Queues](./services/queues.md), [Microservices](./services/microservices.md)                                               |
| Serve OpenAPI, GraphQL, or MCP                              | [OpenAPI](./services/openapi.md), [GraphQL](./services/graphql.md), [MCP](./services/mcp.md)                                                                   |
| Inspect routes, logs, and requests                          | [Application inspection](./platforms/introspection.md), [Logging](./build/logging.md), [Devtools](./services/devtools.md)                                      |
| Configure, deploy, or drain an application                  | [Configuration](./build/configuration.md), [Deployment](./operations/deployment.md), [Lifecycle](./build/lifecycle.md)                                         |
| Author or publish a library                                 | [Libraries](./tooling/libraries.md), [Plugin packages](./tooling/plugin-packages.md), [Releasing](./operations/releasing.md)                                   |
| Check package availability or look up an export             | [Packages](./reference/packages.md), [API reference](./reference/api.md), [Feature status](./reference/feature-status.md)                                      |
| Check support or compatibility guarantees                   | [Support and release lifetime](./reference/support.md), [Stability](./reference/stability.md)                                                                  |

<a id="what-a-page-in-this-set-guarantees"></a>
<a id="contracts-not-prose"></a>

## Check an API contract

Check the [package catalog](./reference/packages.md) for the published release and install commands. Use the [API reference](./reference/api.md) to locate an export and the package documentation to check its options and behavior. Use `aponia manifest` when you need machine-readable names for decorators, error codes, lifecycle hooks, or schematics.

## For AI agents

Read [Working with AI agents](./operations/ai-agents.md) when an agent will edit an application or the framework. The [agent tools](./agent/README.md) page lists commands for inspecting the framework and installing project guidance.

## Maintaining this set

Read [Architecture and style](./build/architecture-and-style.md) before changing the framework. The [docs guide](https://github.com/aponiajs/aponiajs/blob/tanya/docs/AGENTS.md) covers page structure, examples, and updates to the package documentation. Run `bun run docs:lint` and `bun run docs:build` from the repository root to check the Markdown and render the site.
