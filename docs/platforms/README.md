# Platforms

Choose the HTTP platform that will boot your application. This section also
shows how to use features tied to that choice, such as native plugins, typed
clients, and WebSocket connections.

## When to read what

| Page                                                  | Read it when you need to                                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [HTTP platforms and delivery adapters](./adapters.md) | Boot on Elysia, Hono, or H3, or forward requests from Nitro or a serverless host.                 |
| [Deno](./deno.md)                                     | Boot on a native `Deno.serve` listener.                                                           |
| [Cloudflare Workers](./cloudflare.md)                 | Deliver as a Worker fetch handler, with WebSocket gateways in Durable Objects.                    |
| [Platform parity](./platform-parity.md)               | Check whether your routes, probes, and feature packages will behave the same on another platform. |
| [WebSocket gateways](./websockets.md)                 | Register a gateway, validate incoming messages, or send replies and broadcasts.                   |
| [Native Elysia plugins](./native-plugins.md)          | Mount an Elysia plugin and type the fields it adds to a controller's context.                     |
| [Elysia compatibility](./elysia-compatibility.md)     | Pin the supported Elysia version or migrate native calls from 1.4.                                |
| [End-to-end types with Eden Treaty](./eden-treaty.md) | Share the server's inferred Elysia route types with a TypeScript client.                          |
| [Inspecting an application](./introspection.md)       | List compiled routes, providers, and gateways without starting the application.                   |

## Start here

Choose the factory and host that will own your routes in
[HTTP platforms and delivery adapters](./adapters.md). Check
[platform parity](./platform-parity.md) if your application uses a feature that
needs streaming, WebSockets, or another host capability.

For a first application, follow [Install and generate](../learn/02-install-and-generate.md).
Browse the rest of the guides in the [documentation index](../README.md).
