# Jobs and the Outbox

Move work such as sending a welcome email out of the request handler. The
in-process queue in `@aponiajs/queue` runs named jobs, retries failed attempts,
and retains dead letters for inspection. The same package includes an outbox
for recording messages and delivering them through a sink you provide.

Install the package in an existing AponiaJS application.

```bash
bun add @aponiajs/queue
```

Import `QueueModule.forRoot` and register a handler before enqueueing its first
job. This example uses a manual drain to show exactly when the handler runs.
In an application, a provider can register handlers in `onModuleInit` and use
injected dependencies such as a mailer.

```ts
import { Module } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { QueueModule, QueueService } from "@aponiajs/queue";

@Module({
  imports: [QueueModule.forRoot({ queue: { autoStart: false, concurrency: 4, maxAttempts: 5 } })],
})
class AppModule {}

const application = await AponiaFactory.create(AppModule, { logger: false });
const queue = application.get(QueueService);
queue.registerHandler("email.send", (payload) => {
  console.log(payload);
});
queue.enqueue("email.send", { to: "ada@example.com" }, { idempotencyKey: "welcome:ada" });
console.log(await queue.drain());
await application.close();
```

Run the file with `bun run src/main.ts`. The handler prints the payload once.
The drain reports `completed: 1`, `retried: 0`, `deadLettered: 0`, and
`skipped: 0`. With automatic draining enabled, `enqueue` schedules the work.
`pause()` cancels the
scheduled drain, and `resume()` schedules it again. An explicit `drain()` runs
while paused. It processes jobs due at `availableAt` in batches of
`concurrency` and returns without waiting for future jobs.

An invalid registration raises `INVALID_QUEUE_OPTIONS`. Invalid job arguments,
such as an empty name, raise `INVALID_QUEUE_JOB`.

## Retries

A job can fail temporarily. The queue waits `backoffMs * 2^(attempts - 1)` before
retrying, up to `maxBackoffMs`. Among jobs that are due, higher `priority`
values run first. The queue uses enqueue time and then ID to break ties. Each
job inherits `maxAttempts` from its registration and can override that budget
when enqueued.

`jobTimeoutMs` sets a default timeout and `timeoutMs` overrides it for a job.
An overrun reports `QUEUE_JOB_TIMEOUT` through the same retry policy. The
handler receives `(payload, job, signal)`. The signal aborts on timeout and on
queue close. The handler must observe it to stop work. A side effect can still
finish after the attempt has timed out.

`onError` receives each failed attempt. The handler receives a frozen job
snapshot with `attempts` and `lastError`. When the attempt budget runs out, the
queue moves the job to the dead letter list. Use `deadLetters()` to inspect it
and `retryDeadLetter(id)` to give it a fresh budget.

## Idempotency

Pass an `idempotencyKey` when repeated enqueue calls represent the same work.
A second enqueue with the same key returns the existing pending, running, or
dead-lettered job. A completed job releases its key, so a later enqueue can use
it again. The queue passes the payload through unchanged. If a side effect
supports its own idempotency key, pass the job's key to that service as well.

## Outbox

Use an outbox when the application needs to record a message and deliver it
later. `OutboxService.record()` saves the message in the configured outbox.
Call `flush(sink)` after any related database transaction commits. For atomic
persistence, store the outbox row in the same transaction as the business write.
The default in-memory outbox updates immediately and retains recorded messages
after a database rollback.

The queue registration also exports `OutboxService`. An application provider
can inject it and deliver messages through a local sink as follows.

```ts
import { Injectable } from "@aponiajs/common";
import { OutboxService } from "@aponiajs/queue";

@Injectable()
class OrderPublisher {
  constructor(private readonly outbox: OutboxService) {}

  async publishCreated(orderId: string): Promise<void> {
    this.outbox.record("order.created", { orderId });
    const result = await this.outbox.flush((message) => {
      console.log(message.name, message.payload);
    });
    console.log(result);
  }
}
```

The sink sees `order.created` and the result reports `delivered: 1` and
`remaining: 0`. `flush` delivers oldest first. On the first sink rejection it
raises `OUTBOX_DELIVERY_FAILED`, increments that message's attempts, and leaves
it at the front for the next flush. `flush(sink, { signal })` stops between
messages on abort and leaves the undelivered tail. A concurrent flush raises
`INVALID_QUEUE_JOB`. `maxEntries` caps the service's in-memory list and evicts
the oldest entry when full. The persisted row remains in the supplied store
on eviction.

## Durable backlog

Give the queue a `QueueStore` if pending work must be available after a restart.
Pass your store in the queue options when registering the module.

```ts
QueueModule.forRoot({ queue: { store: sharedBacklog } });
```

The store receives every job state. On startup, the service validates the
stored lifecycle states and rebuilds its backlog. It restores a `running` job
as pending and preserves its attempt count. An undeclared state raises
`INVALID_STATE_TRANSITION` during hydration. Assign one consumer to the backlog.
The queue schedules and runs work locally and has no claim or lease operation.

`enqueue` returns before the store finishes writing. Await `queue.flush()` to
wait for the tracked writes and surface the first failure. `MemoryQueueStore`
is a bounded in-memory store suitable for tests.

## Limits

A restart loses jobs without a durable store. The outbox is also process-local
by default. For a persistent outbox, open a Bun SQLite database and pass a
`SqliteOutboxStore` as `outbox.store`.

```ts
QueueModule.forRoot({ outbox: { store: new SqliteOutboxStore({ database }) } });
```

The SQLite store loads messages at startup and writes entries, attempts, and
removals to the supplied database. The application owns that connection.
Database rollback can revert rows on the same SQLite connection while leaving
`OutboxService`'s in-memory list ahead of the database. For a producer that
needs atomic writes and rollback-safe delivery, persist the outbox row through
your transaction and read committed rows in your relay. A backlog or SQLite
outbox belongs to one consumer. Use a broker for multiple consumers. The
bundled outbox has no broker relay.

## Verification

```bash
bun test packages/queue
```

[Package README](../../packages/queue/README.md) · [Database transactions](./database.md#transactions) ·
[Microservices](./microservices.md)
