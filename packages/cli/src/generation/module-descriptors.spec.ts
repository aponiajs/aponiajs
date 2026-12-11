import { describe, expect, test } from "bun:test";
import { analyzeModuleDescriptors } from "../index.ts";

describe("analyzeModuleDescriptors", () => {
  test("reads a module's imports, controllers, providers, and exports in declaration order", () => {
    const source = `import { Module } from "@aponiajs/common";
import { AuditModule } from "./audit.module.ts";
import { UsersController } from "./users.controller.ts";
import { UsersService } from "./users.service.ts";

@Module({
  imports: [AuditModule],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
`;

    expect(analyzeModuleDescriptors(source, "users.module.ts")).toStrictEqual({
      modules: [
        {
          className: "UsersModule",
          imports: [{ expression: "AuditModule", unreadable: undefined }],
          controllers: [{ expression: "UsersController", unreadable: undefined }],
          providers: [{ expression: "UsersService", unreadable: undefined }],
          exports: [{ expression: "UsersService", unreadable: undefined }],
          dependencies: [],
          collectionUnreadable: [],
          unreadable: [],
        },
      ],
      controllers: [],
      injectables: [],
      gateways: [],
      validationModels: [],
      dynamicModules: [],
      pluginImports: [],
    });
  });

  test("reads a module that declares none of its collections as an empty module, not an unreadable one", () => {
    const source = `import { Module } from "@aponiajs/common";

@Module({})
export class EmptyModule {}
`;

    expect(analyzeModuleDescriptors(source, "empty.module.ts").modules).toStrictEqual([
      {
        className: "EmptyModule",
        imports: [],
        controllers: [],
        providers: [],
        exports: [],
        dependencies: [],
        collectionUnreadable: [],
        unreadable: [],
      },
    ]);
  });

  test("reads a provider descriptor call and a string-keyed collection as written", () => {
    const source = `import { Module, createToken, provideValue } from "@aponiajs/common";

const ANSWER = createToken<number>("ANSWER");

@Module({
  "providers": [provideValue(ANSWER, 42)],
})
export class ValuesModule {}
`;

    expect(
      analyzeModuleDescriptors(source, "values.module.ts").modules[0]?.providers,
    ).toStrictEqual([{ expression: "provideValue(ANSWER, 42)", unreadable: undefined }]);
  });

  test("reads an @Injectable class with its constructor dependencies", () => {
    const source = `import { Injectable } from "@aponiajs/common";
import { UsersService } from "./users.service.ts";

@Injectable()
export class AuditService {
  constructor(private readonly usersService: UsersService, readonly label: string) {}
}
`;

    expect(analyzeModuleDescriptors(source, "audit.service.ts").injectables).toStrictEqual([
      {
        className: "AuditService",
        dependencies: [
          { index: 0, source: "type", type: "UsersService" },
          { index: 1, source: "type", type: "string" },
        ],
        unreadable: [],
      },
    ]);
  });

  test("reads a gateway's declared path and defaults an omitted one to /ws", () => {
    const source = `import { WebSocketGateway } from "@aponiajs/common";

@WebSocketGateway()
export class DefaultGateway {}

@WebSocketGateway("chat")
export class ChatGateway {}

@WebSocketGateway({ path: "events" })
export class EventsGateway {}

@WebSocketGateway({})
export class EmptyOptionsGateway {}
`;

    expect(
      analyzeModuleDescriptors(source, "gateways.ts").gateways.map((gateway) => [
        gateway.className,
        gateway.path,
        gateway.unreadable,
      ]),
    ).toStrictEqual([
      ["DefaultGateway", "/ws", []],
      ["ChatGateway", "chat", []],
      ["EventsGateway", "events", []],
      ["EmptyOptionsGateway", "/ws", []],
    ]);
  });

  test("reads a gateway's message handlers, their parameter bindings, and its server properties", () => {
    const source = `import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer } from "@aponiajs/common";
import type { Elysia } from "elysia";

@WebSocketGateway("events")
export class EventsGateway {
  @WebSocketServer()
  server!: Elysia;

  @SubscribeMessage("events.echo")
  echo(@MessageBody("value") value: string, @ConnectedSocket() socket: unknown, plain: string): void {}

  @SubscribeMessage("events.silent")
  silent(): undefined {
    return undefined;
  }

  afterInit(): void {}
}
`;

    // A method with no `@SubscribeMessage()`, a parameter no WebSocket decorator
    // binds, and a lifecycle method are all simply absent: the runtime registers
    // message handlers and nothing else.
    expect(analyzeModuleDescriptors(source, "events.gateway.ts").gateways).toStrictEqual([
      {
        className: "EventsGateway",
        path: "events",
        dependencies: [],
        handlers: [
          {
            event: "events.echo",
            propertyKey: "echo",
            parameters: [
              { index: 0, kind: "message-body", property: "value" },
              { index: 1, kind: "connected-socket", property: undefined },
            ],
          },
          { event: "events.silent", propertyKey: "silent", parameters: [] },
        ],
        serverProperties: ["server"],
        maxPayloadLength: undefined,
        guards: [],
        origins: [],
        idleTimeoutMs: undefined,
        sendPings: undefined,
        unreadable: [],
      },
    ]);
  });

  test("reads a gateway beside a plain field the server-properties scan skips", () => {
    const source = `import { SubscribeMessage, WebSocketGateway } from "@aponiajs/common";

@WebSocketGateway("events")
export class EventsGateway {
  count = 0;

  @SubscribeMessage("events.echo")
  echo(): undefined {
    return undefined;
  }
}
`;

    const gateway = analyzeModuleDescriptors(source, "events.gateway.ts").gateways[0];

    expect(gateway?.className).toBe("EventsGateway");
    expect(gateway?.serverProperties).toEqual([]);
    expect(gateway?.handlers).toHaveLength(1);
    expect(gateway?.unreadable).toEqual([]);
  });

  test("reports every gateway handler and binding it cannot reproduce", () => {
    const source = `import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway } from "@aponiajs/common";

const event = "events.echo";

@WebSocketGateway("events")
export class EventsGateway {
  @SubscribeMessage(event)
  @SubscribeMessage("events.echo")
  twice(): void {}

  @SubscribeMessage("events.bound")
  bound(
    @MessageBody("value") value: string,
    @MessageBody() @ConnectedSocket() doubled: unknown,
    @ConnectedSocket("socket") socket: unknown,
    @MessageBody(dynamic) dynamic: unknown,
  ): void {}

  @SubscribeMessage()
  missing(): void {}
}
`;

    const gateway = analyzeModuleDescriptors(source, "events.gateway.ts").gateways[0]!;

    // A handler declined for one binding keeps whatever else could be read, so the
    // report names the exact parameter rather than the whole method.
    expect(gateway.handlers).toStrictEqual([
      {
        event: "events.bound",
        propertyKey: "bound",
        parameters: [{ index: 0, kind: "message-body", property: "value" }],
      },
    ]);
    expect(gateway.unreadable).toStrictEqual([
      "@SubscribeMessage on the method twice in events.gateway.ts declares more than one event, and a generated gateway states one handler per method.",
      "@SubscribeMessage on the method bound in events.gateway.ts binds the parameter at index 1 more than once, which the platform rejects at startup.",
      "@SubscribeMessage on the method bound in events.gateway.ts declares @ConnectedSocket(...) with arguments.",
      "@SubscribeMessage on the method bound in events.gateway.ts binds the parameter at index 3 to a message property this analysis cannot read statically.",
      "@SubscribeMessage on the method missing in events.gateway.ts declares an event this analysis cannot read statically.",
    ]);
  });

  test("reads a @Validation() model's validator and folds the file's own constants into it", () => {
    const source = `import { Validation } from "@aponiajs/common";
import { t } from "elysia";
import { shared } from "./shared.ts";

const createUserSchema = t.Object({ name: t.String({ minLength: 2 }) });
const updateUserSchema = t.Partial(createUserSchema);
export const listQuerySchema = t.Object({ limit: t.Number() });

@Validation(createUserSchema)
export class CreateUser {}

@Validation(updateUserSchema)
export class UpdateUser {}

@Validation(t.Object({ id: t.String() }))
export class PathParams {}

@Validation(shared)
export class SharedUser {}

@Validation(listQuerySchema)
export class ListQuery {}
`;

    // A module-private constant has no second copy outside its file, so it is
    // folded into the validator the model declared; an exported binding and an
    // import are names another file can write as they are.
    expect(analyzeModuleDescriptors(source, "users.model.ts").validationModels).toStrictEqual([
      {
        className: "CreateUser",
        validator: "t.Object({ name: t.String({ minLength: 2 }) })",
        unreadable: [],
      },
      {
        className: "UpdateUser",
        validator: "t.Partial(t.Object({ name: t.String({ minLength: 2 }) }))",
        unreadable: [],
      },
      { className: "PathParams", validator: "t.Object({ id: t.String() })", unreadable: [] },
      { className: "SharedUser", validator: "shared", unreadable: [] },
      { className: "ListQuery", validator: "listQuerySchema", unreadable: [] },
    ]);
  });

  test("reports a @Validation() model whose validator reads a constant in a cycle", () => {
    const source = `import { Validation } from "@aponiajs/common";
import { t } from "elysia";

let reassigned = t.Object({ name: t.String() });
const first = t.Object({ name: second });
const second = t.Object({ name: first });

@Validation(reassigned)
export class ReassignedUser {}

@Validation(first)
export class CyclicUser {}
`;

    // A `let` can be reassigned after the decorator ran, so it is never folded:
    // the model reports the expression its file wrote, and whether another file
    // can name it is the emitter's question, which it asks against this file's
    // own imports. A cycle of constants has no value to fold at all, so it is
    // reported here with the reason the reader needs.
    expect(analyzeModuleDescriptors(source, "users.model.ts").validationModels).toStrictEqual([
      { className: "ReassignedUser", validator: "reassigned", unreadable: [] },
      {
        className: "CyclicUser",
        validator: undefined,
        unreadable: [
          'The validator of the model CyclicUser in users.model.ts reads "first" through a cycle of constants, which cannot be resolved.',
        ],
      },
    ]);
  });

  test("reads @Inject() tokens by parameter index and declared types for the rest", () => {
    const source = `import { Inject, Injectable, createToken } from "@aponiajs/common";
import { UsersService } from "./users.service.ts";

const AUDIT = createToken<Audit>("AUDIT");
const CONFIG = createToken<Config>("CONFIG");

@Injectable()
export class AuditService {
  constructor(
    private readonly usersService: UsersService,
    @Inject(AUDIT)
    private readonly audit: Audit,
    @Inject(createToken<Clock>("CLOCK"))
    readonly clock: Clock,
    @Inject(CONFIG)
    readonly config: Config,
  ) {}
}
`;

    expect(
      analyzeModuleDescriptors(source, "audit.service.ts").injectables[0]?.dependencies,
    ).toStrictEqual([
      { index: 0, source: "type", type: "UsersService" },
      { index: 1, source: "inject", token: { expression: "AUDIT", kind: "reference" } },
      {
        index: 2,
        source: "inject",
        token: { expression: 'createToken<Clock>("CLOCK")', kind: "injection-token" },
      },
      { index: 3, source: "inject", token: { expression: "CONFIG", kind: "reference" } },
    ]);
  });

  test("reads string and Symbol.for() tokens, which a generated module can reproduce", () => {
    const source = `import { Inject, Injectable } from "@aponiajs/common";

@Injectable()
export class ConfigService {
  constructor(
    @Inject("CONFIG_VALUE") readonly value: string,
    @Inject(Symbol.for("app.clock")) readonly clock: Clock,
    @Inject(Symbol("fresh")) readonly fresh: string,
  ) {}
}
`;

    expect(
      analyzeModuleDescriptors(source, "config.service.ts").injectables[0]?.dependencies,
    ).toStrictEqual([
      { index: 0, source: "inject", token: { expression: '"CONFIG_VALUE"', kind: "string" } },
      {
        index: 1,
        source: "inject",
        token: { expression: 'Symbol.for("app.clock")', kind: "symbol" },
      },
      {
        index: 2,
        source: "unreadable",
        reason:
          "@Inject in config.service.ts names a token this analysis cannot read statically; use a class reference, a string or Symbol.for(...) token, or createToken(...).",
      },
    ]);
  });

  test("reads two decorated classes in one file in declaration order", () => {
    const source = `import { Injectable, Module } from "@aponiajs/common";

@Injectable()
export class FirstService {}

@Module({ providers: [FirstService] })
export class SecondModule {}

@Injectable()
export class ThirdService {}
`;

    const analyzed = analyzeModuleDescriptors(source, "declarations.ts");

    expect(analyzed.modules.map((module) => module.className)).toStrictEqual(["SecondModule"]);
    expect(analyzed.injectables.map((injectable) => injectable.className)).toStrictEqual([
      "FirstService",
      "ThirdService",
    ]);
  });

  test("recognizes decorators imported under an alias and through a namespace", () => {
    const source = `import { Module as Declare, Injectable as Service } from "@aponiajs/common";
import * as aponia from "@aponiajs/common";

@Declare({ exports: [aponia.createToken("NAMED")] })
export class AliasedModule {}

@aponia.Module({ controllers: [] })
export class NamespacedModule {}

@Service()
export class AliasedService {}

@aponia.WebSocketGateway("ns")
export class NamespacedGateway {}
`;

    const analyzed = analyzeModuleDescriptors(source, "aliases.ts");

    expect(analyzed.modules.map((module) => module.className)).toStrictEqual([
      "AliasedModule",
      "NamespacedModule",
    ]);
    expect(analyzed.injectables.map((injectable) => injectable.className)).toStrictEqual([
      "AliasedService",
    ]);
    expect(analyzed.gateways.map((gateway) => [gateway.className, gateway.path])).toStrictEqual([
      ["NamespacedGateway", "ns"],
    ]);
  });

  test("ignores a same-named decorator imported from somewhere else", () => {
    const source = `import { Module } from "./local-decorators.ts";
import { Injectable } from "@aponiajs/common";

@Module({ providers: [NotAService] })
class NotAModule {}

@Module()
class AlsoNotAModule {}

@Injectable()
class IsAService {}

const localModule = { Module };
@localModule.Module()
class NotRecognizedEither {}

(function Module() {})();
`;

    const analyzed = analyzeModuleDescriptors(source, "impostors.ts");

    expect(analyzed.modules).toStrictEqual([]);
    expect(analyzed.injectables.map((injectable) => injectable.className)).toStrictEqual([
      "IsAService",
    ]);
  });

  test("ignores a decorator factory that is never called", () => {
    const source = `import { Injectable, Module, WebSocketGateway } from "@aponiajs/common";

@Module
class UncalledModule {}

@Injectable
class UncalledService {}

@WebSocketGateway
class UncalledGateway {}
`;

    expect(analyzeModuleDescriptors(source, "uncalled.ts")).toStrictEqual({
      modules: [],
      controllers: [],
      injectables: [],
      gateways: [],
      validationModels: [],
      dynamicModules: [],
      pluginImports: [],
    });
  });

  test("returns no declarations for a file that never imports @aponiajs/common", () => {
    const source = `import { Module } from "./local-decorators.ts";

@Module({ providers: [] })
export class Unrelated {}
`;

    expect(analyzeModuleDescriptors(source, "unrelated.ts")).toStrictEqual({
      modules: [],
      controllers: [],
      injectables: [],
      gateways: [],
      validationModels: [],
      dynamicModules: [],
      pluginImports: [],
    });
  });

  test("reports a module whose options are built from a variable instead of dropping it", () => {
    const source = `import { Module } from "@aponiajs/common";

const shared = { controllers: [] };

@Module(shared)
export class SharedModule {}

@Module(buildOptions())
export class BuiltModule {}
`;

    const analyzed = analyzeModuleDescriptors(source, "shared.module.ts");

    expect(analyzed.modules.map((module) => module.className)).toStrictEqual([
      "SharedModule",
      "BuiltModule",
    ]);
    expect(analyzed.modules[0]?.imports).toStrictEqual([]);
    expect(analyzed.modules[0]?.unreadable).toStrictEqual([
      "@Module in shared.module.ts declares options this analysis cannot read statically; write the object literal inline.",
    ]);
    expect(analyzed.modules[1]?.unreadable).toStrictEqual(analyzed.modules[0]?.unreadable);
  });

  test("reports a collection that is not an array literal and a spread that may declare one", () => {
    const source = `import { Module } from "@aponiajs/common";

const providers = [UsersService];

@Module({ providers: declaredElsewhere })
export class ReferencedModule {}

@Module({ providers })
export class ShorthandModule {}

@Module({ ...base, controllers: [UsersController] })
export class SpreadModule {}
`;

    const analyzed = analyzeModuleDescriptors(source, "unreadable.module.ts");

    expect(analyzed.modules.map((module) => module.unreadable)).toStrictEqual([
      [
        '@Module in unreadable.module.ts must declare "providers" as an array literal to be read statically.',
      ],
      ['@Module in unreadable.module.ts declares "providers" outside its options literal.'],
      [
        "@Module in unreadable.module.ts spreads its options, which may declare collections this analysis cannot read.",
      ],
    ]);
  });

  test("reports a spread element, a computed expression, and an unreadable token in a collection", () => {
    const source = `import { Module } from "@aponiajs/common";

const extra = [];

@Module({
  imports: [UsersModule, ...extra],
  providers: [condition ? FirstService : SecondService],
  exports: [Symbol("LEGACY")],
})
export class MixedModule {}
`;

    expect(analyzeModuleDescriptors(source, "mixed.module.ts").modules[0]).toStrictEqual({
      className: "MixedModule",
      imports: [
        { expression: "UsersModule", unreadable: undefined },
        {
          expression: "...extra",
          unreadable:
            "@Module in mixed.module.ts spreads a collection element, which this analysis cannot read.",
        },
      ],
      controllers: [],
      providers: [
        {
          expression: "condition ? FirstService : SecondService",
          unreadable:
            "@Module in mixed.module.ts declares an expression this analysis cannot read statically.",
        },
      ],
      exports: [
        {
          expression: 'Symbol("LEGACY")',
          unreadable:
            "@Module in mixed.module.ts names a token this analysis cannot read statically; use a class reference, a string or Symbol.for(...) token, or createToken(...).",
        },
      ],
      dependencies: [],
      collectionUnreadable: [
        "@Module in mixed.module.ts spreads a collection element, which this analysis cannot read.",
        "@Module in mixed.module.ts declares an expression this analysis cannot read statically.",
        "@Module in mixed.module.ts names a token this analysis cannot read statically; use a class reference, a string or Symbol.for(...) token, or createToken(...).",
      ],
      unreadable: [
        "@Module in mixed.module.ts spreads a collection element, which this analysis cannot read.",
        "@Module in mixed.module.ts declares an expression this analysis cannot read statically.",
        "@Module in mixed.module.ts names a token this analysis cannot read statically; use a class reference, a string or Symbol.for(...) token, or createToken(...).",
      ],
    });
  });

  test("ignores an option the decorator does not read and reports one whose name it cannot name", () => {
    const source = `import { Module } from "@aponiajs/common";

const key = "providers";

@Module({ provider: [UsersService], imports: [UsersModule] })
export class MisspelledModule {}

@Module({ [key]: [UsersService] })
export class ComputedModule {}

@Module({ providers() {} })
export class MethodModule {}
`;

    expect(analyzeModuleDescriptors(source, "misspelled.module.ts").modules).toStrictEqual([
      {
        className: "MisspelledModule",
        imports: [{ expression: "UsersModule", unreadable: undefined }],
        controllers: [],
        providers: [],
        exports: [],
        dependencies: [],
        collectionUnreadable: [],
        unreadable: [],
      },
      {
        className: "ComputedModule",
        imports: [],
        controllers: [],
        providers: [],
        exports: [],
        dependencies: [],
        collectionUnreadable: [
          "@Module in misspelled.module.ts declares an option this analysis cannot read statically.",
        ],
        unreadable: [
          "@Module in misspelled.module.ts declares an option this analysis cannot read statically.",
        ],
      },
      {
        className: "MethodModule",
        imports: [],
        controllers: [],
        providers: [],
        exports: [],
        dependencies: [],
        collectionUnreadable: [
          "@Module in misspelled.module.ts declares an option this analysis cannot read statically.",
        ],
        unreadable: [
          "@Module in misspelled.module.ts declares an option this analysis cannot read statically.",
        ],
      },
    ]);
  });

  test("reports a token that is a namespace member, a factory call, or an @Inject() argument the analysis cannot read", () => {
    const source = `import { Inject, Injectable, Module } from "@aponiajs/common";
import * as shared from "./shared.ts";

@Module({ exports: [shared.UsersService] })
export class NamespacedModule {}

@Injectable()
export class FirstService {
  constructor(@Inject(shared.AUDIT) readonly audit: Audit) {}
}

@Injectable()
export class SecondService {
  constructor(@Inject(buildToken()) readonly token: Token) {}
}
`;

    const analyzed = analyzeModuleDescriptors(source, "tokens.ts");

    expect(analyzed.modules[0]?.unreadable).toStrictEqual([
      "@Module in tokens.ts names a token this analysis cannot read statically; use a class reference, a string or Symbol.for(...) token, or createToken(...).",
    ]);
    expect(analyzed.modules[0]?.exports).toStrictEqual([
      {
        expression: "shared.UsersService",
        unreadable:
          "@Module in tokens.ts names a token this analysis cannot read statically; use a class reference, a string or Symbol.for(...) token, or createToken(...).",
      },
    ]);
    const unreadableReason =
      "@Inject in tokens.ts names a token this analysis cannot read statically; use a class reference, a string or Symbol.for(...) token, or createToken(...).";
    expect(analyzed.injectables[0]?.dependencies).toStrictEqual([
      { index: 0, source: "unreadable", reason: unreadableReason },
    ]);
    expect(analyzed.injectables[0]?.unreadable).toStrictEqual([unreadableReason]);
    expect(analyzed.injectables[1]?.dependencies).toStrictEqual([
      { index: 0, source: "unreadable", reason: unreadableReason },
    ]);
  });

  test("reports a gateway whose path is a variable or read from an object", () => {
    const source = `import { WebSocketGateway } from "@aponiajs/common";

@WebSocketGateway(path)
export class VariableGateway {}

@WebSocketGateway({ path })
export class ShorthandPathGateway {}

@WebSocketGateway({ ...options })
export class SpreadPathGateway {}

@WebSocketGateway({ path: 1 })
export class NumericPathGateway {}

@WebSocketGateway(options)
export class OptionsGateway {}
`;

    expect(
      analyzeModuleDescriptors(source, "paths.ts").gateways.map((gateway) => [
        gateway.className,
        gateway.path,
        gateway.unreadable,
      ]),
    ).toStrictEqual([
      [
        "VariableGateway",
        undefined,
        ["@WebSocketGateway in paths.ts declares a path this analysis cannot read statically."],
      ],
      [
        "ShorthandPathGateway",
        undefined,
        ["@WebSocketGateway in paths.ts declares a path this analysis cannot read statically."],
      ],
      [
        "SpreadPathGateway",
        undefined,
        ["@WebSocketGateway in paths.ts declares a path this analysis cannot read statically."],
      ],
      [
        "NumericPathGateway",
        undefined,
        ["@WebSocketGateway in paths.ts declares a path this analysis cannot read statically."],
      ],
      [
        "OptionsGateway",
        undefined,
        ["@WebSocketGateway in paths.ts declares a path this analysis cannot read statically."],
      ],
    ]);
  });

  test("reports a class that declares no constructor but extends one this file does not read", () => {
    const source = `import { Injectable, Module } from "@aponiajs/common";
import { BaseService } from "./base.service.ts";

@Injectable()
export class DerivedService extends BaseService {}

@Module({ providers: [DerivedService], controllers: [UsersController] })
export class DerivedModule extends BaseModule {}

@Injectable()
export class StandaloneService {}

@Injectable()
export default class extends BaseService {}
`;

    const analyzed = analyzeModuleDescriptors(source, "derived.ts");

    expect(analyzed.injectables[0]).toStrictEqual({
      className: "DerivedService",
      dependencies: [],
      unreadable: [
        "The class DerivedService in derived.ts declares no constructor but extends BaseService, so its dependencies come from a class this analysis does not read.",
      ],
    });
    expect(analyzed.injectables[1]).toStrictEqual({
      className: "StandaloneService",
      dependencies: [],
      unreadable: [],
    });
    expect(analyzed.modules[0]?.controllers).toStrictEqual([
      { expression: "UsersController", unreadable: undefined },
    ]);
    expect(analyzed.modules[0]?.unreadable).toStrictEqual([
      "The class DerivedModule in derived.ts declares no constructor but extends BaseModule, so its dependencies come from a class this analysis does not read.",
    ]);
    expect(analyzed.injectables[2]).toStrictEqual({
      className: "",
      dependencies: [],
      unreadable: [
        "The class in derived.ts declares no constructor but extends BaseService, so its dependencies come from a class this analysis does not read.",
      ],
    });
  });

  test("reports a constructor parameter that declares neither a type nor an @Inject() token", () => {
    const source = `import { Injectable } from "@aponiajs/common";

@Injectable()
export class LooseService {
  constructor(undocumented) {}
}
`;

    expect(analyzeModuleDescriptors(source, "loose.service.ts").injectables[0]).toStrictEqual({
      className: "LooseService",
      dependencies: [
        {
          index: 0,
          source: "unreadable",
          reason:
            "The constructor parameter at index 0 in loose.service.ts declares no type and no @Inject() token.",
        },
      ],
      unreadable: [
        "The constructor parameter at index 0 in loose.service.ts declares no type and no @Inject() token.",
      ],
    });
  });

  test("reads the implementation of an overloaded constructor and the winning duplicate decorator", () => {
    const source = `import { Injectable, Module } from "@aponiajs/common";

@Injectable()
export class OverloadedService {
  constructor(label: string);
  constructor(readonly label: string, readonly count: number) {}
}

@Module({ controllers: [UsersController] })
@Module({ providers: [UsersService] })
export class TwiceModule {}

const factory = (decorator: unknown) => decorator;

@factory(Injectable)()
export class IndirectedService {}
`;

    const analyzed = analyzeModuleDescriptors(source, "overloaded.ts");

    expect(
      analyzed.injectables.find((entry) => entry.className === "OverloadedService")?.dependencies,
    ).toStrictEqual([
      { index: 0, source: "type", type: "string" },
      { index: 1, source: "type", type: "number" },
    ]);
    expect(analyzed.modules.map((module) => module.className)).toStrictEqual(["TwiceModule"]);
    // Decorators are applied bottom-up, so the topmost @Module() call is the one
    // whose metadata the runtime records.
    expect(analyzed.modules[0]?.controllers).toStrictEqual([
      { expression: "UsersController", unreadable: undefined },
    ]);
    expect(analyzed.modules[0]?.providers).toStrictEqual([]);
    expect(analyzed.injectables.some((entry) => entry.className === "IndirectedService")).toBe(
      false,
    );
  });

  test("returns frozen data at every level", () => {
    const source = `import { Inject, Injectable, Module, createToken, WebSocketGateway } from "@aponiajs/common";

const AUDIT = createToken<Audit>("AUDIT");

@Module({ providers: [UsersService], exports: [AUDIT], unrecognized: 1 })
export class UsersModule {
  constructor(@Inject(AUDIT) readonly audit: Audit) {}
}

@Injectable()
export class UsersService extends BaseService {}

@WebSocketGateway(config)
export class ChatGateway {}
`;

    const analyzed = analyzeModuleDescriptors(source, "frozen.ts");

    expect(analyzed.modules.length).toBe(1);
    expect(analyzed.injectables.length).toBe(1);
    expect(analyzed.gateways.length).toBe(1);
    expect(isDeeplyFrozen(analyzed)).toBe(true);
    expect(
      isDeeplyFrozen(analyzeModuleDescriptors(`export class Nothing {}\n`, "nothing.ts")),
    ).toBe(true);
  });

  test("returns the same declarations for the same source every time", () => {
    const source = `import { Injectable, Module } from "@aponiajs/common";

@Module({ providers: [UsersService], controllers: [UsersController] })
export class UsersModule {}

@Injectable()
export class UsersService {}
`;

    const first = analyzeModuleDescriptors(source, "users.module.ts");
    const second = analyzeModuleDescriptors(source, "users.module.ts");

    expect(first).toStrictEqual(second);
    expect(first).not.toBe(second);
  });

  test.each([
    {
      label: "@Module() without an options object",
      source: `import { Module } from "@aponiajs/common";
@Module()
export class UsersModule {}
`,
      message: "@Module in broken.ts must declare exactly one options object.",
    },
    {
      label: "@Module() with two options objects",
      source: `import { Module } from "@aponiajs/common";
@Module({}, {})
export class UsersModule {}
`,
      message: "@Module in broken.ts must declare exactly one options object.",
    },
    {
      label: "@Injectable() with arguments",
      source: `import { Injectable } from "@aponiajs/common";
@Injectable("scope")
export class UsersService {}
`,
      message: "@Injectable in broken.ts must not declare arguments.",
    },
    {
      label: "@Inject() without a token",
      source: `import { Injectable, Inject } from "@aponiajs/common";
@Injectable()
export class UsersService {
  constructor(@Inject() readonly audit: Audit) {}
}
`,
      message: "@Inject in broken.ts must declare exactly one token.",
    },
    {
      label: "@Inject() with two tokens",
      source: `import { Injectable, Inject } from "@aponiajs/common";
@Injectable()
export class UsersService {
  constructor(@Inject(A, B) readonly audit: Audit) {}
}
`,
      message: "@Inject in broken.ts must declare exactly one token.",
    },
    {
      label: "@WebSocketGateway() with two arguments",
      source: `import { WebSocketGateway } from "@aponiajs/common";
@WebSocketGateway("chat", "events")
export class ChatGateway {}
`,
      message: "@WebSocketGateway in broken.ts must declare at most one path or options object.",
    },
    {
      label: "@WebSocketGateway() with an empty path",
      source: `import { WebSocketGateway } from "@aponiajs/common";
@WebSocketGateway("")
export class ChatGateway {}
`,
      message: "@WebSocketGateway in broken.ts must declare a non-empty path.",
    },
    {
      label: "@WebSocketGateway() with an empty options path",
      source: `import { WebSocketGateway } from "@aponiajs/common";
@WebSocketGateway({ path: "" })
export class ChatGateway {}
`,
      message: "@WebSocketGateway in broken.ts must declare a non-empty path.",
    },
    {
      label: "@Validation() with no validator",
      source: `import { Validation } from "@aponiajs/common";
@Validation()
export class CreateUser {}
`,
      message:
        "@Validation on The class CreateUser in broken.ts must declare exactly one validator.",
    },
    {
      label: "@Validation() with two validators",
      source: `import { Validation } from "@aponiajs/common";
@Validation(first, second)
export class CreateUser {}
`,
      message:
        "@Validation on The class CreateUser in broken.ts must declare exactly one validator.",
    },
  ])("throws a plain Error for $label", ({ source, message }) => {
    expect(() => analyzeModuleDescriptors(source, "broken.ts")).toThrow(Error);
    expect(() => analyzeModuleDescriptors(source, "broken.ts")).toThrow(message);
  });
});

describe("gateway policies", () => {
  test("reads the payload limit and handshake guards a gateway declares", () => {
    const source = `import { SubscribeMessage, WebSocketGateway } from "@aponiajs/common";
import { HandshakeGuard } from "./handshake.guard.ts";

@WebSocketGateway({ path: "events", maxPayloadLength: 2048, guards: [HandshakeGuard], origins: ["https://app.example"], idleTimeoutMs: 1500, sendPings: true })
export class EventsGateway {
  @SubscribeMessage("events.echo")
  echo(): string {
    return "echo";
  }
}
`;
    const [gateway] = analyzeModuleDescriptors(source, "events.gateway.ts").gateways;

    expect(gateway).toMatchObject({
      className: "EventsGateway",
      path: "events",
      maxPayloadLength: 2048,
      guards: ["HandshakeGuard"],
      origins: ["https://app.example"],
      idleTimeoutMs: 1500,
      sendPings: true,
      unreadable: [],
    });
  });

  test("reports a payload limit or guard list it cannot read statically", () => {
    const source = `import { WebSocketGateway } from "@aponiajs/common";

@WebSocketGateway({ path: "events", maxPayloadLength: 0, guards: [makeGuard()], origins: [dynamicOrigin] })
export class BrokenGateway {}
`;
    const [gateway] = analyzeModuleDescriptors(source, "broken.gateway.ts").gateways;

    expect(gateway?.maxPayloadLength).toBeUndefined();
    expect(gateway?.guards).toEqual([]);
    expect(gateway?.origins).toEqual([]);
    expect(gateway?.unreadable).toEqual([
      "@WebSocketGateway in broken.gateway.ts must declare maxPayloadLength as a positive integer.",
      "@WebSocketGateway in broken.gateway.ts declares guards this analysis cannot read statically.",
      "@WebSocketGateway in broken.gateway.ts declares origins this analysis cannot read statically.",
    ]);
  });

  test("reports every gateway policy, member, and dependency it cannot read statically", () => {
    const source = `import { Injectable, Optional, SubscribeMessage, WebSocketGateway, WebSocketServer } from "@aponiajs/common";

@Injectable()
export class OptionalDependency {
  constructor(@Optional() dependency?: Dependency) {}
}

@WebSocketGateway({ guards: guardList, origins: originList, idleTimeoutMs: 0, sendPings: reflectiveFlag })
export class OddGateway {
  @SubscribeMessage("events.static")
  static staticHandler(): void {}

  @SubscribeMessage("events.quoted")
  "quoted"(): void {}

  @WebSocketServer()
  "server"!: unknown;
}
`;

    const analyzed = analyzeModuleDescriptors(source, "odd.gateway.ts");
    const [gateway] = analyzed.gateways;

    expect(gateway?.handlers).toEqual([]);
    expect(gateway?.unreadable).toContain(
      "@WebSocketGateway in odd.gateway.ts declares guards this analysis cannot read statically.",
    );
    expect(gateway?.unreadable).toContain(
      "@WebSocketGateway in odd.gateway.ts declares origins this analysis cannot read statically.",
    );
    expect(gateway?.unreadable).toContain(
      "@WebSocketGateway in odd.gateway.ts must declare idleTimeoutMs as a positive integer.",
    );
    expect(gateway?.unreadable).toContain(
      "@WebSocketGateway in odd.gateway.ts declares sendPings this analysis cannot read statically.",
    );
    expect(
      gateway?.unreadable.filter((reason) => reason.includes("not a plain property key")),
    ).toHaveLength(2);

    expect(analyzed.injectables[0]?.unreadable).toEqual([
      "The constructor parameter at index 0 in odd.gateway.ts is marked @Optional(); generated descriptors cannot carry optional dependencies yet, so this class boots from decorators.",
    ]);
  });
});

function isDeeplyFrozen(value: unknown): boolean {
  if (typeof value !== "object" || value === null) {
    return true;
  }
  if (!Object.isFrozen(value)) {
    return false;
  }

  return Object.values(value).every((entry) => isDeeplyFrozen(entry));
}

describe("dynamic module registrations", () => {
  test("reads a forRoot call with literal options inline in imports", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";

@Module({ imports: [CacheModule.forRoot({ ttlMs: 60000, isGlobal: true })] })
export class AppModule {}
`;

    const analyzed = analyzeModuleDescriptors(source, "app.module.ts");
    const entry = analyzed.modules[0]?.imports[0];

    expect(entry?.expression).toBe("CacheModule.forRoot({ ttlMs: 60000, isGlobal: true })");
    expect(entry?.unreadable).toBeUndefined();
    expect(entry?.registration).toStrictEqual({
      moduleClass: "CacheModule",
      method: "forRoot",
      kind: "sync",
      source: "CacheModule.forRoot({ ttlMs: 60000, isGlobal: true })",
      sync: { form: "literal", options: "{ ttlMs: 60000, isGlobal: true }" },
      async: undefined,
      declineCode: undefined,
      declineReason: undefined,
    });
    expect(isDeeplyFrozen(entry?.registration)).toBe(true);
  });

  test("reads a forRoot call with no options as an empty registration", () => {
    const source = `import { Module } from "@aponiajs/common";
import { EventsModule } from "@aponiajs/events";

@Module({ imports: [EventsModule.forRoot()] })
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.sync).toStrictEqual({ form: "empty", options: undefined });
    expect(registration?.declineCode).toBeUndefined();
  });

  test("reads a forRootAsync call with useFactory and its inject tokens", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";
import { ConfigModule } from "@aponiajs/config";
import { CACHE_TTL } from "./tokens.ts";

@Module({
  imports: [
    CacheModule.forRootAsync({
      imports: [ConfigModule],
      inject: [CACHE_TTL],
      useFactory: (ttl: number) => ({ ttlMs: ttl }),
    }),
  ],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.kind).toBe("async");
    expect(registration?.async?.arm).toBe("useFactory");
    expect(registration?.async?.factory).toBe("(ttl: number) => ({ ttlMs: ttl })");
    expect(registration?.async?.inject).toStrictEqual([
      { expression: "CACHE_TTL", kind: "reference" },
    ]);
    expect(registration?.async?.imports).toStrictEqual(["ConfigModule"]);
    expect(registration?.async?.options).toContain("useFactory");
    expect(registration?.declineCode).toBeUndefined();
  });

  test("reads forRootAsync with useClass and with useExisting", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";
import { CacheOptionsFactory } from "./cache-options.factory.ts";
import { ExistingOptionsFactory } from "./existing-options.factory.ts";

@Module({
  imports: [
    CacheModule.forRootAsync({ useClass: CacheOptionsFactory }),
    CacheModule.forRootAsync({ useExisting: ExistingOptionsFactory }),
  ],
})
export class AppModule {}
`;

    const analyzed = analyzeModuleDescriptors(source, "app.module.ts");
    const [withClass, withExisting] = analyzed.modules[0]?.imports ?? [];

    expect(withClass?.registration?.async).toMatchObject({
      arm: "useClass",
      factoryClass: "CacheOptionsFactory",
      factory: undefined,
      existing: undefined,
    });
    expect(withExisting?.registration?.async).toMatchObject({
      arm: "useExisting",
      existing: "ExistingOptionsFactory",
      factory: undefined,
      factoryClass: undefined,
    });
  });

  test("reads a registration bound to an exported const, even without an @aponiajs/common import", () => {
    const source = `import { Database } from "bun:sqlite";
import { DatabaseModule } from "@aponiajs/database";
import { drizzle } from "drizzle-orm/bun-sqlite";

export const database = drizzle(new Database(":memory:"));

export const databaseModule = DatabaseModule.register({ database });
`;

    const analyzed = analyzeModuleDescriptors(source, "infrastructure.ts");

    expect(analyzed.modules).toStrictEqual([]);
    expect(analyzed.dynamicModules).toHaveLength(1);
    expect(analyzed.dynamicModules[0]?.name).toBe("databaseModule");
    expect(analyzed.dynamicModules[0]?.registration.moduleClass).toBe("DatabaseModule");
    expect(analyzed.dynamicModules[0]?.registration.method).toBe("register");
    expect(analyzed.dynamicModules[0]?.registration.sync).toStrictEqual({
      form: "literal",
      options: "{ database }",
    });
  });

  test("reads a forFeature call with a factory function", () => {
    const source = `import { Module } from "@aponiajs/common";
import { ConfigModule } from "@aponiajs/config";

@Module({
  imports: [ConfigModule.forFeature((config) => ({ port: config.PORT }))],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.sync).toStrictEqual({
      form: "function",
      options: "(config) => ({ port: config.PORT })",
    });
    expect(registration?.declineCode).toBeUndefined();
  });

  test("reports a forRoot call whose options are a variable, with its decline code", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";

const options = { ttlMs: 1000 };

@Module({ imports: [CacheModule.forRoot(options)] })
export class AppModule {}
`;

    const analyzed = analyzeModuleDescriptors(source, "app.module.ts");
    const entry = analyzed.modules[0]?.imports[0];

    expect(entry?.registration?.declineCode).toBe("DYNAMIC_OPTIONS_NOT_LITERAL");
    expect(entry?.registration?.declineReason).toContain("[DYNAMIC_OPTIONS_NOT_LITERAL]");
    expect(entry?.unreadable).toBe(entry?.registration?.declineReason);
    expect(analyzed.modules[0]?.collectionUnreadable).toStrictEqual(
      entry?.unreadable === undefined ? [] : [entry.unreadable],
    );
  });

  test("reports a forRootAsync call with no arm and with two arms", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";
import { CacheOptionsFactory } from "./cache-options.factory.ts";

@Module({
  imports: [
    CacheModule.forRootAsync({ imports: [] }),
    CacheModule.forRootAsync({
      useFactory: () => ({ ttlMs: 1 }),
      useClass: CacheOptionsFactory,
    }),
  ],
})
export class AppModule {}
`;

    const analyzed = analyzeModuleDescriptors(source, "app.module.ts");
    const [missing, ambiguous] = analyzed.modules[0]?.imports ?? [];

    expect(missing?.registration?.declineCode).toBe("DYNAMIC_ASYNC_ARM_MISSING");
    expect(ambiguous?.registration?.declineCode).toBe("DYNAMIC_ASYNC_ARM_AMBIGUOUS");
  });

  test("reports a registration call with more than one argument", () => {
    const source = `import { Module } from "@aponiajs/common";
import { ServeStaticModule } from "@aponiajs/serve-static";

@Module({
  imports: [ServeStaticModule.forRoot({ rootDir: "/a" }, { rootDir: "/b" })],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_OPTIONS_ARITY");
  });

  test("reports options that read import.meta", () => {
    const source = `import { Module } from "@aponiajs/common";
import { ViewModule } from "@aponiajs/view";

@Module({
  imports: [
    ViewModule.register({
      defaultEngine: "blade",
      rootDir: new URL("./", import.meta.url).pathname,
    }),
  ],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_OPTIONS_UNREADABLE");
    expect(registration?.declineReason).toContain("import.meta");
  });

  test("reports async options that read import.meta", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";

@Module({
  imports: [
    CacheModule.forRootAsync({
      useFactory: () => ({ rootDir: new URL("./", import.meta.url).pathname }),
    }),
  ],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_OPTIONS_UNREADABLE");
    expect(registration?.declineReason).toContain("import.meta");
  });

  test("reports a useFactory inject token it cannot read", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";

@Module({
  imports: [
    CacheModule.forRootAsync({
      inject: [Symbol("TTL")],
      useFactory: (ttl: number) => ({ ttlMs: ttl }),
    }),
  ],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_INJECT_TOKEN_NOT_IMPORTABLE");
  });

  test("reports a useFactory that is not a function, identifier, or property access", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";

@Module({
  imports: [CacheModule.forRootAsync({ useFactory: buildOptions() })],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_FACTORY_NOT_COPYABLE");
  });

  test("reports async options that are not an object literal", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";

const asyncOptions = { useFactory: () => ({ ttlMs: 1 }) };

@Module({ imports: [CacheModule.forRootAsync(asyncOptions)] })
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_ASYNC_OPTIONS_NOT_LITERAL");
  });

  test("ignores a call in imports that is not a registration", () => {
    const source = `import { Module } from "@aponiajs/common";
import { provideValue } from "@aponiajs/common";

@Module({ imports: [provideValue("TOKEN", "value")] })
export class AppModule {}
`;

    const entry = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0];

    expect(entry?.registration).toBeUndefined();
    expect(entry?.unreadable).toBeUndefined();
  });

  test("does not record a registration bound to let", () => {
    const source = `import { CacheModule } from "@aponiajs/cache";

let cacheModule = CacheModule.forRoot({ ttlMs: 1 });
`;

    expect(analyzeModuleDescriptors(source, "mutable.ts").dynamicModules).toStrictEqual([]);
  });

  test("reports a forFeature factory function that reads import.meta", () => {
    const source = `import { Module } from "@aponiajs/common";
import { ConfigModule } from "@aponiajs/config";

@Module({
  imports: [ConfigModule.forFeature((config) => ({ root: import.meta.url }))],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_OPTIONS_UNREADABLE");
    expect(registration?.declineReason).toContain("import.meta");
  });

  test("reports async options that spread another object", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";

const base = { inject: [] };

@Module({
  imports: [CacheModule.forRootAsync({ ...base, useFactory: () => ({ ttlMs: 1 }) })],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_ASYNC_OPTIONS_NOT_LITERAL");
  });

  test("reports async imports that are not an array literal", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";
import { ConfigModule } from "@aponiajs/config";

@Module({
  imports: [
    CacheModule.forRootAsync({
      imports: ConfigModule,
      useFactory: () => ({ ttlMs: 1 }),
    }),
  ],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_ASYNC_IMPORT_NOT_RECORDABLE");
  });

  test("reports an async imports entry that is not a module reference", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";

@Module({
  imports: [
    CacheModule.forRootAsync({
      imports: ["ConfigModule"],
      useFactory: () => ({ ttlMs: 1 }),
    }),
  ],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_ASYNC_IMPORT_NOT_RECORDABLE");
  });

  test("reports a useClass that is not a class reference", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";

@Module({
  imports: [CacheModule.forRootAsync({ useClass: "CacheOptionsFactory" })],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_FACTORY_CLASS_NOT_IMPORTABLE");
  });

  test("reports a useExisting that is not a provider reference", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";

@Module({
  imports: [CacheModule.forRootAsync({ useExisting: 42 })],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_EXISTING_NOT_IMPORTABLE");
  });

  test("reports an inject list that is not an array literal", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";
import { CACHE_TTL } from "./tokens.ts";

@Module({
  imports: [
    CacheModule.forRootAsync({
      inject: CACHE_TTL,
      useFactory: (ttl: number) => ({ ttlMs: ttl }),
    }),
  ],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_INJECT_TOKEN_NOT_IMPORTABLE");
  });

  test("reports an inject list that spreads another list", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";
import { CACHE_TTL } from "./tokens.ts";

const tokens = [CACHE_TTL];

@Module({
  imports: [
    CacheModule.forRootAsync({
      inject: [...tokens],
      useFactory: (ttl: number) => ({ ttlMs: ttl }),
    }),
  ],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.declineCode).toBe("DYNAMIC_INJECT_TOKEN_NOT_IMPORTABLE");
  });

  test("reads a useFactory named by a shorthand property", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";

const useFactory = () => ({ ttlMs: 1 });

@Module({
  imports: [CacheModule.forRootAsync({ useFactory })],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    expect(registration?.async?.arm).toBe("useFactory");
    expect(registration?.async?.factory).toBe("useFactory");
    expect(registration?.declineCode).toBeUndefined();
  });

  test("declines a useFactory written as a method shorthand, whose key cannot be named", () => {
    const source = `import { Module } from "@aponiajs/common";
import { CacheModule } from "@aponiajs/cache";

@Module({
  imports: [
    CacheModule.forRootAsync({
      useFactory() {
        return { ttlMs: 1 };
      },
    }),
  ],
})
export class AppModule {}
`;

    const registration = analyzeModuleDescriptors(source, "app.module.ts").modules[0]?.imports[0]
      ?.registration;

    // A method shorthand has no value to copy, and its key is one the analysis
    // cannot name, so the options are not a readable literal.
    expect(registration?.declineCode).toBe("DYNAMIC_ASYNC_OPTIONS_NOT_LITERAL");
  });
});

describe("native plugin imports", () => {
  test("reads a definePlugin call bound to an exported const", () => {
    const source = `import { definePlugin } from "@aponiajs/platform-elysia";
import { Elysia } from "elysia";

export const clock = definePlugin(
  new Elysia({ name: "clock" }).decorate("now", () => new Date().toISOString()),
  { key: "clock" },
);
export type clock = typeof clock;
`;

    const analyzed = analyzeModuleDescriptors(source, "clock.plugin.ts");

    expect(analyzed.pluginImports).toStrictEqual([{ name: "clock", exported: true }]);
  });

  test("reads a plugin import even when the file imports nothing from @aponiajs/common", () => {
    const source = `import { definePlugin } from "@aponiajs/platform-elysia";
import { Elysia } from "elysia";

export const clock = definePlugin(new Elysia({ name: "clock" }), { key: "clock" });
`;

    const analyzed = analyzeModuleDescriptors(source, "clock.plugin.ts");

    expect(analyzed.modules).toStrictEqual([]);
    expect(analyzed.pluginImports).toStrictEqual([{ name: "clock", exported: true }]);
  });

  test("follows an aliased definePlugin import and records an unexported binding", () => {
    const source = `import { definePlugin as plugin } from "@aponiajs/platform-elysia";
import { Elysia } from "elysia";

const clock = plugin(new Elysia({ name: "clock" }), { key: "clock" });
`;

    const analyzed = analyzeModuleDescriptors(source, "clock.plugin.ts");

    expect(analyzed.pluginImports).toStrictEqual([{ name: "clock", exported: false }]);
  });

  test("ignores a same-named call from another package and a non-const binding", () => {
    const source = `import { definePlugin } from "./other-plugin.ts";
import { definePlugin as platformPlugin } from "@aponiajs/platform-elysia";
import { Elysia } from "elysia";

export const other = definePlugin(new Elysia({ name: "other" }));
let mutable = platformPlugin(new Elysia({ name: "mutable" }));
`;

    const analyzed = analyzeModuleDescriptors(source, "plugins.ts");

    expect(analyzed.pluginImports).toStrictEqual([]);
  });

  test("ignores a const whose initializer is not a call", () => {
    const source = `import { definePlugin } from "@aponiajs/platform-elysia";
import { Elysia } from "elysia";

const retries = 3;
export const clock = definePlugin(new Elysia({ name: "clock" }), { key: "clock" });
`;

    const analyzed = analyzeModuleDescriptors(source, "clock.plugin.ts");

    expect(analyzed.pluginImports).toStrictEqual([{ name: "clock", exported: true }]);
  });
});
