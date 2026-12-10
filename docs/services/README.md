# Services

Add a service package when an AponiaJS application needs to protect a route,
store data, run background work, exchange messages, or serve a protocol. Each
package is opt-in. The guides show where to register it and which storage,
transport, or deployment decisions belong to the application.

## When to read what

| Page                                          | Read it to                                                                                                                                             |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Authentication and authorization](./auth.md) | Protect a route with bearer tokens, roles, and permissions. Configure OpenID Connect, refresh rotation, or revocation when the application needs them. |
| [Jobs and the outbox](./queues.md)            | Run work in the application process, retry failed jobs, and deliver recorded messages in order.                                                        |
| [Database](./database.md)                     | Register a Drizzle client, group writes in a transaction, and apply SQL migrations in order.                                                           |
| [GraphQL](./graphql.md)                       | Mount a GraphQL Yoga endpoint and resolve fields through injected services.                                                                            |
| [Microservices](./microservices.md)           | Dispatch a request or event to a controller and choose an in-process or broker transport.                                                              |
| [Model Context Protocol (MCP)](./mcp.md)      | Expose tools, resources, and prompts over HTTP or standard input and output.                                                                           |
| [OpenAPI](./openapi.md)                       | Publish a document that describes the application's compiled HTTP routes.                                                                              |
| [Observability defaults](./observability.md)  | Switch the OpenAPI document, metrics, tracing, and health probes on and off, with the production rules for each.                                        |
| [Typed client](./client.md)                   | Call an application's routes from a typed client, identical on Elysia, Hono, and H3.                                                                   |
| [Devtools](./devtools.md)                     | Inspect the module graph, routes, logs, and request history during development.                                                                        |

## Start here

If this is your first feature package, see how a module makes providers visible
before importing a registration. For HTTP services, check the platform and
capability requirements before deploying. [Modules](../learn/03-modules.md) ·
[Platform parity](../platforms/platform-parity.md)

Return to the [documentation index](../README.md).
