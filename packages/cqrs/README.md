# @aponiajs/cqrs

```bash
bun add @aponiajs/cqrs@alpha
```

Nest-compatible CQRS module (`CommandBus`, `QueryBus`, `EventBus`, `@Saga()`, `AggregateRoot`) for AponiaJS without RxJS.

`CqrsModule.forRoot()` registers the three buses and `EventPublisher`, and
discovers `@CommandHandler()`, `@QueryHandler()`, `@EventsHandler()`, and
`@Saga()` providers automatically — list handlers as ordinary providers in
any module. The module is global by default; pass
`CqrsModule.forRoot({ isGlobal: false })` to scope it to importing modules.

## Usage

```ts
import { Module } from "@aponiajs/common";
import { CommandBus, CommandHandler, CqrsModule, type ICommandHandler } from "@aponiajs/cqrs";
import { AponiaFactory } from "@aponiajs/platform-elysia";

class CreateItemCommand {
  constructor(public readonly name: string) {}
}

@CommandHandler(CreateItemCommand)
class CreateItemHandler implements ICommandHandler<CreateItemCommand, string> {
  async execute(command: CreateItemCommand): Promise<string> {
    return `created:${command.name}`;
  }
}

@Module({
  imports: [CqrsModule.forRoot()],
  providers: [CreateItemHandler],
})
class AppModule {}

const app = await AponiaFactory.createApplicationContext(AppModule, { logger: false });
const result = await app.get(CommandBus).execute(new CreateItemCommand("widget"));
```

Executing a command or query with no registered handler throws an
`AponiaError` with code `MISSING_PROVIDER`.

## Queries

Queries mirror commands: one `@QueryHandler()` per query class, dispatched
through `QueryBus`:

```ts
import { QueryBus, QueryHandler, type IQueryHandler } from "@aponiajs/cqrs";

class GetItemQuery {
  constructor(public readonly id: string) {}
}

@QueryHandler(GetItemQuery)
class GetItemHandler implements IQueryHandler<GetItemQuery, { id: string }> {
  execute(query: GetItemQuery) {
    return { id: query.id };
  }
}

// with GetItemHandler listed as a provider:
const item = await app.get(QueryBus).execute(new GetItemQuery("item-1"));
```

## Events

Publish domain events on `EventBus`; every `@EventsHandler()` registered for
the event class runs, and `publish()` resolves after all handlers settle.
One handler class may listen to several event types:

```ts
import { EventBus, EventsHandler, type IEventHandler } from "@aponiajs/cqrs";

class ItemCreatedEvent {
  constructor(public readonly id: string) {}
}

@EventsHandler(ItemCreatedEvent)
class ItemCreatedHandler implements IEventHandler<ItemCreatedEvent> {
  handle(event: ItemCreatedEvent): void {
    console.log(`created ${event.id}`);
  }
}

// with ItemCreatedHandler listed as a provider:
await app.get(EventBus).publish(new ItemCreatedEvent("item-1"));
await app.get(EventBus).publishAll([new ItemCreatedEvent("item-2")]);
```

`EventBus` also exposes the event stream directly: `events(signal?)` yields
every published event as an `AsyncIterable`, and `ofType(EventClass, signal?)`
filters it to one event type. Pass an `AbortSignal` to end the iteration.

## Sagas

A saga is a provider method marked `@Saga()`. It receives the event stream
as an `AsyncIterable` and yields commands, which are dispatched on
`CommandBus` in order. Yielding `undefined` skips dispatch for that event:

```ts
import { Injectable } from "@aponiajs/common";
import { Saga, type IEvent } from "@aponiajs/cqrs";

@Injectable()
class ItemSagas {
  @Saga()
  async *onItemCreated(events: AsyncIterable<IEvent>) {
    for await (const event of events) {
      if (event instanceof ItemCreatedEvent) {
        yield new CreateItemCommand(`copy-of-${event.id}`);
      }
    }
  }
}
```

List the saga class as a provider; discovery starts it against the event
bus, and it stops when the application shuts down.

## Aggregates

`AggregateRoot` tracks uncommitted domain events. `apply(event)` records the
event and calls the matching `on<EventClassName>` method on the aggregate if
one exists. `EventPublisher.mergeObjectContext(aggregate)` binds
`aggregate.commit()` to `EventBus.publishAll()`, so committing publishes
every recorded event and clears the buffer:

```ts
import { AggregateRoot, EventPublisher } from "@aponiajs/cqrs";

class ItemAggregate extends AggregateRoot {
  create(id: string): void {
    this.apply(new ItemCreatedEvent(id));
  }

  onItemCreatedEvent(event: ItemCreatedEvent): void {
    // fold the event into aggregate state
  }
}

const aggregate = app.get(EventPublisher).mergeObjectContext(new ItemAggregate());
aggregate.create("item-1");
await aggregate.commit(); // publishes ItemCreatedEvent, buffer cleared
```

`getUncommittedEvents()` inspects the buffer, `uncommit()` clears it without
publishing, and `loadFromHistory(events)` replays past events through the
`on<EventClassName>` methods without recording them as uncommitted.

See the [complete package catalog](../../docs/reference/packages.md) for
every package.
