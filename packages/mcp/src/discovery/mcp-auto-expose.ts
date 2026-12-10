import {
  AponiaError,
  compileRoutes,
  compileSlotValidator,
  getControllerMetadata,
  httpErrors,
  isStandardSchema,
  isValidatorSchema,
  resolveRouteValidator,
  type ClassToken,
  type CompiledRoute,
  type CompiledSlotValidator,
  type McpPrimitiveMetadata,
  type ModuleDefinition,
  type RouteContext,
  type RouteValidatorInput,
} from "@aponiajs/common";
import { getApplicationContainer } from "@aponiajs/core";
import type { McpContext } from "../interfaces/mcp-context.interface.ts";
import type { ResolvedMcpOptions } from "../interfaces/mcp-module.interface.ts";
import type { McpPrimitivePlan } from "../interfaces/mcp-plan.interface.ts";

type McpContainer = NonNullable<ReturnType<typeof getApplicationContainer>>;

/** The slot values one auto-exposed call carries into the handler. */
interface AutoExposeSlots {
  readonly params: Record<string, unknown>;
  readonly query: Record<string, unknown>;
  readonly body: unknown;
}

/** The compiled validators one route's slots run through. */
interface CompiledRouteValidators {
  readonly params: CompiledSlotValidator | undefined;
  readonly query: CompiledSlotValidator | undefined;
  readonly body: CompiledSlotValidator | undefined;
  readonly headers: CompiledSlotValidator | undefined;
  readonly cookie: CompiledSlotValidator | undefined;
}

/**
 * One route's flat-input plan, computed once at discovery.
 *
 * The property names each slot validator describes decide how a flat tool
 * input is partitioned; `strict` states whether every present slot described
 * its shape, which decides whether unknown properties are refused.
 */
interface RouteInputPlan {
  readonly pathNames: readonly string[];
  readonly queryPropNames: readonly string[] | undefined;
  readonly bodyPropNames: readonly string[] | undefined;
  readonly strict: boolean;
  readonly compiled: CompiledRouteValidators;
}

/** The Standard Schema shape the SDK reads, without importing its type. */
export interface StandardSchemaLike {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) =>
      | { readonly value?: unknown; readonly issues?: readonly { readonly message: string }[] }
      | Promise<{
          readonly value?: unknown;
          readonly issues?: readonly { readonly message: string }[];
        }>;
    readonly jsonSchema?: {
      readonly input: () => Record<string, unknown>;
      readonly output: () => Record<string, unknown>;
    };
  };
}

const toolNamePattern = /^[A-Za-z0-9_.-]{1,128}$/;
const pathParameterPattern = /:([A-Za-z0-9_]+)/g;

/**
 * Lowers every allowlisted controller's routes into MCP tool plans.
 *
 * Only the controllers listed in `options.autoExpose.allow` are read. A route
 * becomes one tool named `<controller>.<method>`; a Server-Sent Events route
 * has no tool equivalent and is skipped. A duplicate tool name, a route whose
 * slot schema cannot be represented as a tool input, or a validator of an
 * unknown kind fails the boot, the same way the provider scan fails it.
 *
 * @internal
 */
export function autoExposedPlans(
  container: McpContainer,
  module: ModuleDefinition,
  options: ResolvedMcpOptions,
): McpPrimitivePlan[] {
  const allowed = new Set<unknown>(options.autoExpose.allow);
  const plans: McpPrimitivePlan[] = [];

  for (const definition of module.controllers) {
    const controller = definition.useClass as ClassToken<unknown>;
    if (!allowed.has(controller)) {
      continue;
    }

    const metadata = getControllerMetadata(controller);
    if (metadata === undefined) {
      throw new AponiaError(
        "INVALID_CONTROLLER",
        `Class "${controller.name}" is missing the @Controller() decorator.`,
        { controller: controller.name },
      );
    }

    // The cached instance the platform mounts: one construction serves both
    // the HTTP routes and these tools. A request-scoped controller has no
    // instance outside a request, so allowlisting one fails the boot with a
    // MISSING_REQUEST_CONTEXT diagnostic instead of exposing it half-built.
    const instance = container.instantiateController(module, definition) as object;
    const routes = compileRoutes(controller, metadata.path);

    for (const route of routes) {
      // A streaming route answers over time; a tool call answers once.
      if (route.sse === true) {
        continue;
      }

      const handler = (instance as Record<string | symbol, unknown>)[route.propertyKey];
      if (typeof handler !== "function") {
        throw new AponiaError(
          "INVALID_MCP_PRIMITIVE",
          `${String(controller.name)}.${String(route.propertyKey)} is decorated but is not a method.`,
          { provider: String(controller.name), method: String(route.propertyKey) },
        );
      }

      const name = toolNameForRoute(controller, route.propertyKey);
      if (!toolNamePattern.test(name)) {
        throw new AponiaError(
          "INVALID_MCP_PRIMITIVE",
          `${String(controller.name)}.${String(route.propertyKey)} declares an invalid MCP name "${name}".`,
          { provider: String(controller.name), method: String(route.propertyKey), name },
        );
      }

      const plan = planRouteInput(route);
      plans.push(
        Object.freeze({
          kind: "tool",
          name,
          metadata: Object.freeze({
            kind: "tool",
            name,
            description: `${route.method} ${route.path}`,
            inputSchema: buildAutoExposeInputSchema(
              route,
              plan,
            ) as unknown as McpPrimitiveMetadata["inputSchema"],
          } satisfies McpPrimitiveMetadata),
          instance,
          classToken: controller,
          methodName: route.propertyKey,
          handler: createAutoExposeHandler(route, instance, plan),
          metatype: route.parameters[0]?.metatype,
          module,
          guards: Object.freeze([...options.guards, ...route.enhancers.guards]),
          interceptors: Object.freeze([...options.interceptors, ...route.enhancers.interceptors]),
          filters: Object.freeze([...route.enhancers.filters, ...options.filters]),
          // Route pipes bind HTTP slots, so they do not transfer to MCP calls.
          // Slot validation happens in the handler instead.
          pipes: Object.freeze([...options.pipes]),
        }),
      );
    }
  }

  return plans;
}

/**
 * Names one route's tool: the controller name without its `Controller` suffix,
 * lowercased, plus the handler method name.
 *
 * @internal
 */
export function toolNameForRoute(
  controller: ClassToken<unknown>,
  methodName: string | symbol,
): string {
  const raw = controller.name ?? "";
  const stripped = raw.endsWith("Controller") ? raw.slice(0, -"Controller".length) : raw;
  if (stripped.length === 0) {
    throw new AponiaError(
      "INVALID_MCP_PRIMITIVE",
      `Controller "${raw}" has no name to derive an MCP tool name from.`,
      { provider: raw },
    );
  }
  const base = stripped[0]!.toLowerCase() + stripped.slice(1);
  return `${base}.${String(methodName)}`;
}

/**
 * Builds one route's flat-input plan: which properties belong to which slot,
 * whether unknown properties are refused, and the compiled slot validators.
 *
 * A slot whose validator cannot state its shape leaves its properties open.
 * A slot whose validator is not an object schema cannot be mapped onto a flat
 * input, and a property name claimed by two slots is ambiguous, so both fail
 * the boot. A validator of an unknown kind fails the boot when its slot is
 * compiled, rather than passing a value through unvalidated.
 *
 * @internal
 */
export function planRouteInput(route: CompiledRoute): RouteInputPlan {
  const schema = route.schema;
  const paramsJson = jsonSchemaOf(schema?.params);
  const queryJson = jsonSchemaOf(schema?.query);
  const bodyJson = jsonSchemaOf(schema?.body);
  const pathNames = pathParameterNames(route.path);

  const paramsProperties = objectProperties(paramsJson, "params", route);
  const queryProperties = objectProperties(queryJson, "query", route);
  const bodyProperties = objectProperties(bodyJson, "body", route);

  for (const name of Object.keys(paramsProperties)) {
    if (!pathNames.includes(name)) {
      throw new AponiaError(
        "INVALID_MCP_PRIMITIVE",
        `Route "${route.method} ${route.path}" declares a params property "${name}" that is not a path parameter.`,
        { route: `${route.method} ${route.path}`, property: name },
      );
    }
  }
  for (const name of pathNames) {
    if (name in queryProperties || name in bodyProperties) {
      throw new AponiaError(
        "INVALID_MCP_PRIMITIVE",
        `Route "${route.method} ${route.path}" maps path parameter "${name}" onto a query or body property of the same name.`,
        { route: `${route.method} ${route.path}`, property: name },
      );
    }
  }
  for (const name of Object.keys(queryProperties)) {
    if (name in bodyProperties) {
      throw new AponiaError(
        "INVALID_MCP_PRIMITIVE",
        `Route "${route.method} ${route.path}" maps "${name}" onto both a query and a body property.`,
        { route: `${route.method} ${route.path}`, property: name },
      );
    }
  }

  return {
    pathNames: Object.freeze(pathNames),
    queryPropNames:
      queryJson === undefined ? undefined : Object.freeze(Object.keys(queryProperties)),
    bodyPropNames: bodyJson === undefined ? undefined : Object.freeze(Object.keys(bodyProperties)),
    strict:
      (schema?.params === undefined || paramsJson !== undefined) &&
      (schema?.query === undefined || queryJson !== undefined) &&
      (schema?.body === undefined || bodyJson !== undefined),
    compiled: {
      params: compileSlotValidator(schema?.params, "params", true),
      query: compileSlotValidator(schema?.query, "query", true),
      body: compileSlotValidator(schema?.body, "body", false),
      headers: compileSlotValidator(schema?.headers, "headers", true),
      cookie: compileSlotValidator(schema?.cookie, "cookie", true),
    },
  };
}

/**
 * Builds the tool's input schema from the route's slot validators.
 *
 * The schema is one flat object: path parameters by name, then the query and
 * body properties the slot validators describe. A validator that cannot state
 * its shape leaves its properties open, and the call-time validation still
 * runs it.
 *
 * @internal
 */
export function buildAutoExposeInputSchema(
  route: CompiledRoute,
  plan: RouteInputPlan = planRouteInput(route),
): StandardSchemaLike {
  const schema = route.schema;
  const queryJson = jsonSchemaOf(schema?.query);
  const bodyJson = jsonSchemaOf(schema?.body);

  const properties: Record<string, unknown> = {};
  for (const name of plan.pathNames) {
    properties[name] = { type: "string" };
  }
  Object.assign(
    properties,
    objectProperties(queryJson, "query", route),
    objectProperties(bodyJson, "body", route),
  );
  const required = [...plan.pathNames, ...requiredOf(queryJson), ...requiredOf(bodyJson)];
  const merged = {
    type: "object",
    properties,
    ...(required.length === 0 ? {} : { required: [...new Set(required)] }),
    additionalProperties: !plan.strict,
  };

  return {
    "~standard": {
      version: 1,
      vendor: "aponia",
      validate: (value: unknown) =>
        normalizeAutoExposeInput(value, route, plan).then(
          () => ({ value }),
          (error: unknown) => ({ issues: [{ message: messageOf(error) }] }),
        ),
      jsonSchema: {
        input: () => merged,
        output: () => merged,
      },
    },
  };
}

/**
 * Calls one controller method with arguments bound from the MCP call.
 *
 * The input is normalized into slots first, so a direct invocation gets the
 * same split and validation the SDK's schema check performs. Headers and
 * cookies come from the call's request, never from the tool input.
 *
 * @internal
 */
export function createAutoExposeHandler(
  route: CompiledRoute,
  instance: object,
  plan: RouteInputPlan = planRouteInput(route),
): (input: unknown, call: unknown) => Promise<unknown> {
  const handler = (instance as Record<string | symbol, unknown>)[route.propertyKey] as (
    ...arguments_: unknown[]
  ) => unknown;
  return async (input: unknown, call: unknown) => {
    const context = call as McpContext;
    const slots = await normalizeAutoExposeInput(input, route, plan, context);
    const args = bindArguments(route, slots, context);
    return await handler.apply(instance, args);
  };
}

/**
 * Splits one flat tool input into the route's slots and validates each one.
 *
 * Path parameters come from the route path by name. Query and body properties
 * are partitioned by the property names their validators describe; leftover
 * properties fold into the body when the route declares one, into the query
 * when it declares one, and otherwise into whichever slot the handler reads.
 * A strictly described route refuses unknown properties instead. A body the
 * caller did not populate stays `undefined`, the way an HTTP call with no
 * body reaches the handler.
 *
 * @internal
 */
export async function normalizeAutoExposeInput(
  input: unknown,
  route: CompiledRoute,
  plan: RouteInputPlan,
  call?: McpContext,
): Promise<AutoExposeSlots> {
  if (input === undefined) {
    input = {};
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw httpErrors.badRequest("An auto-exposed tool call needs an object input.");
  }
  const record = input as Record<string, unknown>;
  const schema = route.schema;

  const params: Record<string, unknown> = {};
  for (const name of plan.pathNames) {
    if (!(name in record)) {
      throw httpErrors.badRequest(`Missing path parameter "${name}".`);
    }
    params[name] = record[name];
  }

  const rest: Record<string, unknown> = { ...record };
  for (const name of plan.pathNames) {
    delete rest[name];
  }

  let query: Record<string, unknown> = {};
  let body: Record<string, unknown> | undefined;
  if (plan.queryPropNames !== undefined) {
    for (const name of plan.queryPropNames) {
      if (name in rest) {
        query[name] = rest[name];
        delete rest[name];
      }
    }
  }
  if (plan.bodyPropNames !== undefined) {
    body = {};
    for (const name of plan.bodyPropNames) {
      if (name in rest) {
        body[name] = rest[name];
        delete rest[name];
      }
    }
  }

  const leftover = Object.keys(rest);
  if (leftover.length > 0) {
    if (plan.strict) {
      throw httpErrors.badRequest(
        `Unknown properties for "${route.method} ${route.path}": ${leftover.join(", ")}.`,
      );
    }
    if (schema?.body !== undefined) {
      body = { ...body, ...rest };
    } else if (schema?.query !== undefined) {
      query = { ...query, ...rest };
    } else if (route.parameters.some((parameter) => parameter.kind === "body")) {
      body = { ...body, ...rest };
    } else if (route.parameters.some((parameter) => parameter.kind === "query")) {
      query = { ...query, ...rest };
    } else if (route.method === "GET" || route.method === "DELETE" || route.method === "HEAD") {
      query = { ...query, ...rest };
    } else {
      body = { ...body, ...rest };
    }
  }

  const validatedParams = (await validateSlotValue(plan.compiled.params, params)) as Record<
    string,
    unknown
  >;
  const validatedQuery = (await validateSlotValue(plan.compiled.query, query)) as Record<
    string,
    unknown
  >;
  const validatedBody = await validateSlotValue(
    plan.compiled.body,
    body ?? (schema?.body !== undefined ? {} : undefined),
  );

  if (call !== undefined) {
    const headers = headersOf(call);
    const cookie = cookiesOf(call);
    await validateSlotValue(plan.compiled.headers, headers);
    await validateSlotValue(plan.compiled.cookie, cookie);
  }

  return { params: validatedParams, query: validatedQuery, body: validatedBody };
}

async function validateSlotValue(
  compiled: CompiledSlotValidator | undefined,
  value: unknown,
): Promise<unknown> {
  if (compiled === undefined) {
    return value;
  }
  return await compiled(value);
}

/** The `:name` segments of a compiled route path, in order. */
function pathParameterNames(path: string): string[] {
  return [...path.matchAll(pathParameterPattern)].map((match) => match[1]!);
}

/**
 * Reads one slot validator's JSON Schema, when the validator states one.
 *
 * A Standard Schema validator answers through its `jsonSchema` hook; a
 * TypeBox schema already is a JSON Schema object, and the round-trip drops its
 * symbol marker. Anything else leaves the shape unknown, and the call-time
 * validation still runs the validator itself.
 */
function jsonSchemaOf(
  validator: RouteValidatorInput | undefined,
): Record<string, unknown> | undefined {
  if (validator === undefined) {
    return undefined;
  }
  const resolved = resolveRouteValidator(validator);
  if (isStandardSchema(resolved)) {
    try {
      // `jsonSchema` is a Standard JSON Schema extension, not part of the base
      // `~standard` props, so it is read structurally and may be absent.
      const standard = resolved["~standard"] as {
        readonly jsonSchema?: {
          readonly input?: (options: { readonly target: string }) => unknown;
        };
      };
      const json = standard.jsonSchema?.input?.({ target: "draft-2020-12" });
      return isRecord(json) ? json : undefined;
    } catch {
      return undefined;
    }
  }
  if (isValidatorSchema(resolved)) {
    try {
      const json = JSON.parse(JSON.stringify(resolved)) as unknown;
      return isRecord(json) ? json : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** The object properties one slot's JSON Schema declares. */
function objectProperties(
  json: Record<string, unknown> | undefined,
  slot: "params" | "query" | "body",
  route: CompiledRoute,
): Record<string, unknown> {
  if (json === undefined) {
    return {};
  }
  if (json.type !== "object" && !(json.type === undefined && isRecord(json.properties))) {
    throw new AponiaError(
      "INVALID_MCP_PRIMITIVE",
      `Route "${route.method} ${route.path}" cannot be auto-exposed: its "${slot}" schema is not an object schema.`,
      { route: `${route.method} ${route.path}`, slot },
    );
  }
  return isRecord(json.properties) ? (json.properties as Record<string, unknown>) : {};
}

function requiredOf(json: Record<string, unknown> | undefined): string[] {
  if (json === undefined || !Array.isArray(json.required)) {
    return [];
  }
  return (json.required as unknown[]).filter((entry): entry is string => typeof entry === "string");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Invalid input.";
}

/** Binds one handler's arguments from the normalized slots and the call. */
function bindArguments(route: CompiledRoute, slots: AutoExposeSlots, call: McpContext): unknown[] {
  const context = routeContextOf(route, slots, call);
  const count = route.declaredParameterCount ?? route.parameters.length;
  const args: unknown[] = Array.from({ length: count }, () => undefined);
  for (const parameter of route.parameters) {
    args[parameter.index] = valueOfParameter(parameter, slots, context, call);
  }
  if (route.parameters.length === 0 && count === 1) {
    args[0] = context;
  }
  return args;
}

function valueOfParameter(
  parameter: CompiledRoute["parameters"][number],
  slots: AutoExposeSlots,
  context: RouteContext,
  call: McpContext,
): unknown {
  switch (parameter.kind) {
    case "body":
      return pick(slots.body, parameter.property);
    case "query":
      return pick(slots.query, parameter.property);
    case "params":
      return pick(slots.params, parameter.property);
    case "headers":
      return pick(context.headers, parameter.property?.toLowerCase());
    case "cookie":
      return pick(context.cookie, parameter.property);
    case "ip":
      return undefined;
    case "host": {
      const request = requestOf(call);
      try {
        return new URL(request.url).hostname;
      } catch {
        return undefined;
      }
    }
    case "store":
      return {};
    case "context":
      return context;
    case "request":
      return context.request;
    case "set":
      return context.set;
    case "status":
      return undefined;
    case "custom":
      return parameter.factory?.(parameter.data, context);
  }
}

function pick(value: unknown, property: string | undefined): unknown {
  if (property === undefined) {
    return value;
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  return (value as Record<string, unknown>)[property];
}

/** The route context a handler reads when it declares no parameter binding. */
function routeContextOf(
  route: CompiledRoute,
  slots: AutoExposeSlots,
  call: McpContext,
): RouteContext {
  return {
    body: slots.body,
    query: slots.query,
    params: slots.params,
    headers: headersOf(call),
    cookie: cookiesOf(call),
    request: requestOf(call, route),
    path: route.path,
    set: { status: undefined, headers: {} },
  } as unknown as RouteContext;
}

function requestOf(call: McpContext, route?: CompiledRoute): Request {
  const request = requestHeadersOf(call);
  if (request !== undefined) {
    return request;
  }
  const method = route === undefined || route.method === "ALL" ? "GET" : route.method;
  return new Request(`http://localhost${route?.path ?? "/mcp"}`, { method });
}

/** The request the call arrived on, from either side of the call context. */
function requestHeadersOf(call: McpContext): Request | undefined {
  if (call.requestInfo instanceof Request) {
    return call.requestInfo;
  }
  if (call.request instanceof Request) {
    return call.request;
  }
  return undefined;
}

function headersOf(call: McpContext): Record<string, string | undefined> {
  const request = requestHeadersOf(call);
  if (request === undefined) {
    return {};
  }
  return Object.fromEntries(request.headers.entries());
}

function cookiesOf(call: McpContext): Record<string, string | undefined> {
  const header = headersOf(call).cookie;
  if (header === undefined) {
    return {};
  }
  const cookies: Record<string, string | undefined> = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) {
      continue;
    }
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}
