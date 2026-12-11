import { DiscoveryService, Injectable, type OnModuleInit } from "@aponiajs/common";
import { CommandBus } from "./buses/command-bus.service.ts";
import { EventBus } from "./buses/event-bus.service.ts";
import { QueryBus } from "./buses/query-bus.service.ts";
import { getRegisteredCommandHandlers } from "./decorators/command-handler.decorator.ts";
import { getRegisteredEventsHandlers } from "./decorators/events-handler.decorator.ts";
import { getRegisteredQueryHandlers } from "./decorators/query-handler.decorator.ts";
import { getRegisteredSagas } from "./decorators/saga.decorator.ts";
import type {
  ICommand,
  ICommandHandler,
  IEvent,
  IEventHandler,
  IQuery,
  IQueryHandler,
  ISaga,
} from "./interfaces/cqrs.interface.ts";

/**
 * Discovers `@CommandHandler`, `@QueryHandler`, `@EventsHandler`, and `@Saga`
 * providers registered in the container and wires them to the buses on module init.
 *
 * Resolution runs through `DiscoveryService`, the one seam that resolves
 * decorator registries through the container; the registries stay the
 * decorators' own. A handler the boot does not provide is skipped; a handler
 * that fails while the container constructs it fails the boot rather than
 * disappearing silently.
 */
@Injectable()
export class CqrsExplorer implements OnModuleInit {
  readonly #discovery: DiscoveryService;
  readonly #commandBus: CommandBus;
  readonly #queryBus: QueryBus;
  readonly #eventBus: EventBus;

  constructor(
    discovery: DiscoveryService,
    commandBus: CommandBus,
    queryBus: QueryBus,
    eventBus: EventBus,
  ) {
    this.#discovery = discovery;
    this.#commandBus = commandBus;
    this.#queryBus = queryBus;
    this.#eventBus = eventBus;
  }

  onModuleInit(): void {
    for (const { instance, meta: commandClass } of this.#discovery.providersWithMeta(
      getRegisteredCommandHandlers(),
    )) {
      this.#commandBus.registerHandler(
        commandClass,
        instance as ICommandHandler<ICommand, unknown>,
      );
    }

    for (const { instance, meta: queryClass } of this.#discovery.providersWithMeta(
      getRegisteredQueryHandlers(),
    )) {
      this.#queryBus.registerHandler(queryClass, instance as IQueryHandler<IQuery, unknown>);
    }

    for (const { instance, meta: eventClasses } of this.#discovery.providersWithMeta(
      getRegisteredEventsHandlers(),
    )) {
      const handler = instance as IEventHandler<IEvent>;
      for (const eventClass of eventClasses) {
        this.#eventBus.registerHandler(eventClass, handler);
      }
    }

    for (const { instance, meta: propertyKeys } of this.#discovery.providersWithMeta(
      getRegisteredSagas(),
    )) {
      const saga = instance as Record<string | symbol, unknown>;
      for (const key of propertyKeys) {
        const method = saga[key];
        if (typeof method === "function") {
          this.#eventBus.registerSaga((events) =>
            (method as ISaga<IEvent, ICommand>).call(saga, events),
          );
        }
      }
    }
  }
}
