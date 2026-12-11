# WebSocket Gateways

Add a gateway when clients need to exchange named messages over a WebSocket.
A gateway is a provider, so its constructor dependencies follow normal module
visibility rules. AponiaJS carries the message name and payload in a JSON
`{ event, data }` envelope. The platform owns the upgrade and the socket.

| Platform    | `@ConnectedSocket()` | `@WebSocketServer()`    | Broadcast                  |
| ----------- | -------------------- | ----------------------- | -------------------------- |
| Hono and H3 | `GatewaySocket`      | `GatewayServer`         | `server.emit(event, data)` |
| Node        | `GatewaySocket`      | `GatewayServer`         | `server.emit(event, data)` |
| Deno        | `GatewaySocket`      | `GatewayServer`         | `server.emit(event, data)` |
| Elysia      | Native `ElysiaWS`    | Root Elysia application | Native `publish`           |

See [Platform parity](./platform-parity.md#websocket-deltas) when choosing a
host for the gateway.

## Define a gateway

Use `@WebSocketGateway()` to choose the upgrade path and `@SubscribeMessage()`
to name an event. Start with a service that supplies the reply payload.

```ts
// src/chat.service.ts
import { Injectable } from "@aponiajs/common";

@Injectable()
export class ChatService {
  create(text: string): { readonly text: string } {
    return { text };
  }
}
```

In `src/chat.gateway.ts`, read `text` from the incoming `data` object and pass it
to the service. A `WsResponse` sends the result under `chat.message`.

```ts
import { MessageBody, SubscribeMessage, WebSocketGateway, type WsResponse } from "@aponiajs/common";
import { ChatService } from "./chat.service.ts";

@WebSocketGateway("/chat")
export class ChatGateway {
  constructor(private readonly chatService: ChatService) {}

  @SubscribeMessage("chat.send")
  sendMessage(@MessageBody("text") text: string): WsResponse<{ readonly text: string }> {
    return { event: "chat.message", data: this.chatService.create(text) };
  }
}
```

Register the gateway and service in the module's `providers`. Bootstrap
constructs gateways from class providers in the module graph. A decorated
class outside that collection stays unmounted.

```ts
import { Module } from "@aponiajs/common";
import { ChatGateway } from "./chat.gateway.ts";
import { ChatService } from "./chat.service.ts";

@Module({
  providers: [ChatGateway, ChatService],
})
export class ChatModule {}
```

`@WebSocketGateway()` defaults to `/ws`. Use a string for a custom path or an
options object such as `{ path: "/chat" }`. The upgrade shares the HTTP
application's server and port.

### Gateway options, handshake guards, and payload bounds

Use the options object to set admission and connection policies. This example
checks an `AuthGuard` and an origin allowlist before admitting clients, sets a
65,536-byte payload limit, and enables idle pings. Register `AuthGuard` as a
provider visible to the gateway module.

```ts
@WebSocketGateway({
  path: "/chat",
  guards: [AuthGuard],
  maxPayloadLength: 65536,
  origins: ["https://app.example"],
  idleTimeoutMs: 30_000,
  sendPings: true,
})
export class ChatGateway {}
```

| Option             | Behavior                                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`             | Sets the upgrade path on every platform. The default is `/ws`.                                                                                                                                                                                                                                                                                           |
| `guards`           | Elysia runs guards during the HTTP upgrade. Returning `false` gets `403`. A thrown error follows Elysia's HTTP error handling. Hono, H3, Node, and Deno run guards before the upgrade. Returning `false` or throwing gets `403`. On Hono and H3 the verdict is memoized by the upgrade request and on-open is only a fallback.                           |
| `maxPayloadLength` | Elysia enforces the limit at the native frame boundary. The dispatcher can also return `INVALID_WEBSOCKET_MESSAGE` for oversized messages that reach it. Hono and H3 set a Bun listener limit and check the size of messages that reach the shared dispatcher. Node enforces the limit in the `ws` server; Deno checks it per message in the dispatcher. |
| `origins`          | The upgrade handler compares the request's `Origin` exactly. A missing or disallowed origin gets `403` when the list is set. A host that cannot enforce a list refuses the gateway.                                                                                                                                                                      |
| `idleTimeoutMs`    | Sets the idle timeout. Native servers use whole seconds, so the platform rounds up to at least one second.                                                                                                                                                                                                                                               |
| `sendPings`        | Enables server pings, which help keep an idle connection open through a proxy.                                                                                                                                                                                                                                                                           |

Refused connections skip `handleConnection()` and cannot invoke message
handlers. The guard context provides the upgrade request through
`switchToHttp().getRequest().request` and the gateway class through `getClass()`.
See [Platform parity](./platform-parity.md#websocket-deltas) for how each
platform combines the payload limit, idle timeout, and ping settings on Bun.
When another host owns the server, that host sets the server-wide options.

### Message schema validation

Validate incoming `data` before passing it to the handler. The schema below
requires a `text` string with at least one character.

```ts
import { t } from "elysia";

const ChatMessageSchema = t.Object({
  text: t.String({ minLength: 1 }),
});

@SubscribeMessage("chat.send", { data: ChatMessageSchema })
sendMessage(@MessageBody("text") text: string): WsResponse<{ text: string }> {
  return {
    event: "chat.message",
    data: { text },
  };
}
```

The `data` slot accepts Standard Schema validators such as Zod, ArkType, and
Valibot, TypeBox validators, and `@Validation()` model classes. Each platform
passes the validated payload to the handler. A validation failure skips the
handler and sends `INVALID_WEBSOCKET_MESSAGE` in an exception frame.

### Declare a gateway as data

Use `defineWebSocketGateway` on Elysia when you want to declare the gateway plan
explicitly. `aponia build` also writes gateway plans to
`descriptors.generated.ts`. The result is a class provider. It can sit beside
decorated gateways in the same module graph.

```ts
import { defineModule } from "@aponiajs/common";
import { defineWebSocketGateway } from "@aponiajs/platform-elysia";
import { ChatGateway } from "./chat.gateway.ts";
import { ChatService } from "./chat.service.ts";

export const ChatModule = defineModule({
  id: "ChatModule",
  providers: [
    defineWebSocketGateway(ChatGateway, {
      path: "/chat",
      guards: [AuthGuard],
      maxPayloadLength: 65536,
      inject: [ChatService],
      handlers: [
        {
          event: "chat.send",
          schema: { data: ChatMessageSchema },
          propertyKey: "sendMessage",
          parameters: [{ index: 0, kind: "message-body", property: "text" }],
        },
      ],
    }),
    ChatService,
    AuthGuard,
  ],
});
```

This plan binds `sendMessage` to `chat.send` and supplies its one argument.
Here `AuthGuard` and `ChatMessageSchema` are the same values used in the options
and validation examples. To inject a socket into a second handler parameter,
add a binding with `index: 1`, `kind: "connected-socket"`, and
`property: undefined`. Use `serverProperties` for properties that would carry
`@WebSocketServer()` in decorated code.

Bootstrap reads `afterInit`, `handleConnection`, and `handleDisconnect` from
the instance. Both authoring forms use the same path and event checks, native
route registration, envelope, and error handling.

## Answering one client and broadcasting

On Hono, H3, Node, and Deno, use `GatewaySocket` to reach one peer and `GatewayServer` to
reach all peers on the gateway. Use these types when H3 exposes its native
WebSocket route to a host that can perform the upgrade. The separate Nitro
`toNitroHandler()` adapter forwards Fetch requests only.

```ts
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  type GatewayServer,
  type GatewaySocket,
} from "@aponiajs/common";

@WebSocketGateway("/events")
export class EventsGateway {
  @WebSocketServer()
  server!: GatewayServer;

  @SubscribeMessage("events.join")
  join(@MessageBody("room") room: string, @ConnectedSocket() client: GatewaySocket): void {
    client.subscribe(room);
    client.emit("events.subscribed", { room });
    this.server.emit("events.joined", { room });
  }
}
```

`client.emit(event, data)` sends `events.subscribed` to the requesting client.
`server.emit(event, data)` sends `events.joined` to every connected client on
the gateway, regardless of topic.
`client.send(raw)` writes a raw text frame. `client.close(code, reason)` closes
the connection. `client.subscribe` and `client.publish` reach topic primitives
where the runtime provides them.

On Elysia use the native `send` and `publish` methods. A handler that needs to
run unchanged across platforms can return its result and let the gateway
send the reply. See [The Elysia surface](#the-elysia-surface).

## Wire protocol and handler results

Send a JSON object to the gateway path. Its `event` selects the handler and
its `data` carries the payload. Use this frame with the chat gateway above.

```json
{
  "event": "chat.send",
  "data": {
    "text": "Hello"
  }
}
```

`@MessageBody()` injects all of `data`. `@MessageBody("text")` reads one
property. `@ConnectedSocket()` supplies the platform's socket. The example
returns a `chat.message` frame with the value produced by `ChatService`.

| Handler result                                    | Reply                                                                 |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| `undefined`                                       | No frame                                                              |
| Ordinary value, including `null`, `false`, or `0` | One frame under the subscribed event                                  |
| `WsResponse`                                      | One frame under the event named in the result                         |
| Promise                                           | Once resolved, the result follows the same rules                      |
| Generator or async generator                      | Each yielded result follows the same rules and is sent in yield order |

The result contract is shared by all five platforms and uses native
JavaScript values and iterators. Decorated gateway events are discovered at
runtime, outside the inferred Eden route contract. To expose a statically
typed WebSocket route, register it with Elysia's `.ws()` inside
`configureNative`. See [Eden's static inference boundary](./eden-treaty.md#static-inference-boundary).

## Lifecycle

Use the lifecycle methods to configure the mounted gateway, react to a client
opening a connection, or clean up after it disconnects. This example receives
the gateway server on initialization and logs the client ID on close.

```ts
import {
  WebSocketGateway,
  WebSocketServer,
  type GatewayServer,
  type GatewaySocket,
  type OnGatewayDisconnect,
  type OnGatewayInit,
} from "@aponiajs/common";

@WebSocketGateway("/events")
export class EventsGateway
  implements OnGatewayInit<GatewayServer>, OnGatewayDisconnect<GatewaySocket>
{
  @WebSocketServer()
  server!: GatewayServer;

  afterInit(server: GatewayServer): void {
    // The server reference is assigned and the platform is ready to be configured.
    void server;
  }

  handleDisconnect(client: GatewaySocket): void {
    console.log(`${client.id} disconnected`);
  }
}
```

The platform assigns `@WebSocketServer()` properties before `afterInit`.
`handleConnection(client)` runs on open after admission. `handleDisconnect(client)`
runs on close. The gateway awaits lifecycle promises and ignores their return
values. Use `GatewayServer` and `GatewaySocket` on Hono, H3, Node, and Deno. Use
`WebSocketServerRef` and `WebSocketClient` on Elysia. An Elysia gateway with
request scope gets one handler instance per socket and skips `afterInit`.

For a managed application, `application.close()` asks the listener to close
active connections by default on all five platforms. Pass `false` when the
application owns its own drain policy. See [Lifecycle](../build/lifecycle.md).

## Errors

Bootstrap checks canonical gateway paths and subscription names before the
application listens. A path collision raises `DUPLICATE_WEBSOCKET_GATEWAY`.
Duplicate events raise `DUPLICATE_WEBSOCKET_HANDLER`. Elysia checks event names
within each gateway. Hono, H3, Node, and Deno also reject a repeated event across gateways.
On Elysia, invalid handler and server property declarations raise
`INVALID_WEBSOCKET_GATEWAY`. Promised and asynchronous Elysia plugins finish
composing before the native gateway path collision check runs.

A message failure sends an `exception` frame. Here an Elysia client sent an
event with no subscribed handler.

```json
{
  "event": "exception",
  "data": {
    "code": "UNKNOWN_WEBSOCKET_EVENT",
    "message": "No WebSocket handler is registered for this event."
  }
}
```

Malformed envelopes and invalid payloads use `INVALID_WEBSOCKET_MESSAGE`.
Unexpected handler failures use `WEBSOCKET_HANDLER_ERROR`. The standard frame
includes a code and a safe message. Stack and cause stay on the server.

Use `@UseFilters()` on the gateway class to handle a message handler failure on
any platform. Hono, H3, Node, and Deno also support `@UseFilters()` on the message handler
and run those filters first. The filter receives an `ArgumentsHost` with
`getType()` set to `"ws"`. A filter's reply follows the normal handler result
rules. Returning `undefined` or `null`, or throwing, lets later filters or
the standard exception frame answer.

## The Elysia surface

Elysia supplies the `ElysiaWS` socket and the root application. The aliases
`WebSocketClient` and `WebSocketServerRef` from `@aponiajs/platform-elysia`
expose those types directly. The socket supports native `send`, `publish`,
`subscribe`, `unsubscribe`, `close`, `ping`, and `pong`.

Use the native topic methods to subscribe this peer to `room` and publish a
`room.joined` message to that topic.

```ts
@SubscribeMessage("room.join")
joinRoom(
  @MessageBody("room") room: string,
  @ConnectedSocket() client: WebSocketClient,
): void {
  client.subscribe(room);
  client.publish(room, {
    event: "room.joined",
    data: { clientId: client.id },
  });
}
```

For custom handshake hooks or gateway-wide Elysia schemas, register a native
`.ws()` route with `configureNative` and mount the `elysia/websocket`
capability. AponiaJS gateways use the native WebSocket protocol. Socket.IO
namespaces, adapter-managed rooms, and acknowledgement callbacks are outside
that protocol. Return `WsResponse` to send an explicit reply event.

## Verify it

Run the focused tests or start the example server. Connect to
`ws://localhost:3070/chat` and send the `chat.send` frame above. The example
replies with a `chat.message` envelope.

```bash
bun test packages/platform-elysia/src/websockets/websocket-gateway.spec.ts
bun test packages/common/src/websockets/websocket-gateway.spec.ts
bun run example:websockets
```

[WebSocket example](../../examples/websockets/README.md) ·
[Elysia adapter README](../../packages/platform-elysia/README.md) ·
[Platform parity](./platform-parity.md) ·
[Testing](../build/testing.md) ·
[Dependency injection](../build/dependency-injection.md)
