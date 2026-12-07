# Microservices

Use a message handler when another component needs to request data or notify
your service of an event over a transport. In AponiaJS, `@MessagePattern()`
handles a request and returns a reply. `@EventPattern()` handles an event.
Elysia's `AponiaFactory` compiles the handlers at startup and connects the
configured transports. The application owns broker provisioning and access
policy.

Install the package. Start with the in-memory transport to check both handlers
in one process before connecting a broker.

```bash
bun add @aponiajs/microservices
```

```ts
import { Controller, EventPattern, MessagePattern, Module, Payload } from "@aponiajs/common";
import { InMemoryTransport } from "@aponiajs/microservices";
import { AponiaFactory } from "@aponiajs/platform-elysia";

@Controller("orders")
class OrdersController {
  @MessagePattern("orders.findOne")
  findOne(@Payload("id") id: string) {
    return { id, found: true };
  }

  @EventPattern("orders.created")
  created(@Payload("id") id: string): void {
    console.log(`Recorded order ${id}`);
  }
}

@Module({ controllers: [OrdersController] })
class AppModule {}

const transport = new InMemoryTransport();
const application = await AponiaFactory.create(AppModule, {
  logger: false,
  microservices: [transport],
});
console.log(await transport.send("orders.findOne", { id: "42" }));
await transport.emit("orders.created", { id: "42" });
await application.close();
```

Run the file with `bun run src/main.ts`. The request returns
`{ id: "42", found: true }` and the event handler prints `Recorded order 42`.
The methods can inject providers through their controller's constructor.
A handler can receive the whole payload or bind a single property with
`@Payload("key")`. Numeric patterns use their string form, so
`@MessagePattern(7)` answers `send(7)`. A request for an unregistered request
pattern fails with `UNKNOWN_MESSAGE_PATTERN`.

## Two layers

Pass a `MicroserviceTransport` from `@aponiajs/common` to the application.
The immutable handler table is compiled once per boot. The boot hands the
transport a dispatcher through `subscribe` and calls `close` during shutdown.

```ts
interface MicroserviceTransport {
  readonly name: string;
  subscribe(handler: MicroserviceHandler): Promise<void> | void;
  close(): Promise<void> | void;
}
```

`InMemoryTransport` implements the boot contract directly. For a broker,
`createMicroserviceServer` implements the boot contract by wrapping a broker
`Transport`. The broker seam connects, publishes bytes, subscribes, and closes.
The server adds envelope decoding, target checks, reply allowlists, in-flight
limits, and settlement decisions. `createMicroserviceClient` uses the same
broker seam and adds reply correlation, timeouts, and pending-call bounds.

## Wire contract

Broker messages use Concise Binary Object Representation (CBOR) v1 envelopes.
An envelope accepts only the declared keys, up to 1 MiB, 32 nesting levels, and
100,000 items.

```ts
type Outbound =
  | {
      v: 1;
      kind: "request";
      id: string;
      pattern: string;
      data: unknown;
      target: string;
      replyTo: string;
    }
  | {
      v: 1;
      kind: "event";
      id: string;
      pattern: string;
      data: unknown;
      target: string;
    };
```

A reply matches the request ID and carries a `value` or a `{ code, message }`
failure. The client acknowledges and discards replies whose IDs are no longer
pending. For a malformed request, the server can return
`INVALID_MICROSERVICE_ENVELOPE` if it can read the request ID and the reply
destination and that destination is allowed.

## Request and reply

To run the same controller across processes, start a NATS server and install
its SDK with `bun add nats`. Keep the controller, `AppModule`, and factory
import from the first example. Replace the `InMemoryTransport` import and the
code after `AppModule` with the server and client below. The client and server
also work from separate processes with the same destinations.

```ts
import {
  createMicroserviceClient,
  createMicroserviceServer,
  natsTransport,
} from "@aponiajs/microservices";

const server = createMicroserviceServer({
  transport: natsTransport({ servers: ["nats://127.0.0.1:4222"] }),
  subscriptions: [{ destination: "orders.requests", consumerGroup: "orders" }],
  target: "orders",
  replyDestinations: ["orders.replies.orders-1"],
});
const application = await AponiaFactory.create(AppModule, { microservices: [server] });

const client = createMicroserviceClient({
  transport: natsTransport({ servers: ["nats://127.0.0.1:4222"] }),
  destination: "orders.requests",
  replyTo: "orders.replies.orders-1",
  target: "orders",
  requestTimeoutMs: 15_000,
});

await client.connect();
console.log(await client.send("orders.findOne", { id: "42" }));
await client.emit("orders.created", { id: "42" });
await client.close();
await application.close();
```

`send` returns the handler's value and rejects with `MicroserviceCallError` for
a failed reply, a timeout (`MICROSERVICE_REQUEST_TIMEOUT`), a full pending-call
queue (`MICROSERVICE_CLIENT_OVERLOADED`), or a publish failure. `emit` resolves
when the adapter completes its publish operation. The event handler sends no
reply, so `emit` gives no confirmation that the handler ran.

Set `replySubscription` when the broker publishes and consumes replies through
different resources. In Google Pub/Sub, `replyTo` names the topic and
`replySubscription` names this client's subscription to that topic.

## Adapters

Install the SDK for the adapter you choose. Each is an optional peer. A missing
peer raises `MICROSERVICE_TRANSPORT_UNAVAILABLE` when `connect` runs and reports
the missing package.

| Factory                    | Transport           | SDK                    |
| -------------------------- | ------------------- | ---------------------- |
| `natsTransport`            | `nats`              | `nats`                 |
| `mqttTransport`            | `mqtt`              | `mqtt`                 |
| `rabbitmqTransport`        | `rabbitmq`          | `rabbitmq-client`      |
| `kafkaTransport`           | `kafka`             | `kafkajs`              |
| `redisTransport`           | `redis`             | `redis`                |
| `sqsTransport`             | `aws-sqs`           | `@aws-sdk/client-sqs`  |
| `pubSubTransport`          | `gcp-pubsub`        | `@google-cloud/pubsub` |
| `azureServiceBusTransport` | `azure-service-bus` | `@azure/service-bus`   |
| `grpcTransport`            | `grpc`              | `@grpc/grpc-js`        |

Adapters validate options before opening a connection and load their SDKs in
`connect`. Their errors omit connection strings, credentials, payloads, and SDK
causes. Choose a transport based on its delivery and settlement behavior.

- MQTT uses quality of service (QoS) 1 and a persistent session. The SDK
  settles deliveries when it handles the message event.
- RabbitMQ requeues a negatively acknowledged (`nack`) delivery and uses
  publisher confirms.
- Kafka commits the next offset after a reply is published. A `nack` pauses
  the partition without committing its offset. The partition resumes on
  restart. Create topics before connecting.
- Redis Streams acknowledges with `XACK` and reclaims stale pending entries
  with `XAUTOCLAIM`. It encodes envelope bytes as base64 text in stream fields.
- Amazon Simple Queue Service (SQS) long-polls and deletes a message after a
  reply. A `nack` makes it immediately visible again. The adapter uses a
  256 KiB limit.
- Pub/Sub publishes to a topic and receives through a subscription. A
  successful reply triggers an acknowledgement. A `nack` returns the delivery.
- Azure Service Bus completes or abandons a peek-lock message. It renews the
  lock while the handler runs.
- gRPC connects directly. Configure `listen` on the service host and `address`
  on the peer. The client publishes with unary `Publish` and receives replies
  over the server-streaming `Subscribe` call.

Provision topics, queues, exchanges, subscriptions, and dead-letter resources
before deployment. Give each cloud client its own reply destination.

## Targets and isolation

Set `target` when services share a broker so a server can check the intended
recipient before dispatch. A request for another target receives
`INVALID_MICROSERVICE_MESSAGE`. An event for another target is discarded.

Set `replyDestinations` to the exact names the server may reply to, especially
when producers are outside your trust boundary. `consumerGroup` maps to NATS
queue groups, MQTT shared subscriptions, Kafka and Redis consumer groups, or
Pub/Sub subscription identities. Grouped events are load-balanced.

## Lifecycle

Transports start after providers, controllers, and `onApplicationBootstrap`
finish. A start failure aborts the boot and closes transports that already
started. `application.close()` closes transports after the native server stops
and before module-destroy hooks.

After closing a broker transport, create a fresh one for the next connection.
Reconnecting the closed instance raises `MICROSERVICE_TRANSPORT_UNAVAILABLE`.
An `InMemoryTransport` can be reused once its application closes.

## Security and limits

Authorize producers before dispatch and validate each handler's input. The
message envelope defines a wire format. Access control belongs to the broker
and the application.

Defaults are the `default` target, a 10-second connection timeout, a
30-second request timeout, a 1 MiB envelope, 1,000 in-flight deliveries,
1,000 pending calls, and a 5-second server close budget. Delivery semantics
follow the transport. Treat duplicate delivery as possible and use the broker
for any dead-letter routing or ordering guarantees it supports. Only decorated
controllers contribute message metadata to the handler table.

## Verification

```bash
bun test packages/microservices
```

[Package README](../../packages/microservices/README.md) ·
[Jobs and the Outbox](./queues.md) · [Platform parity](../platforms/platform-parity.md)
