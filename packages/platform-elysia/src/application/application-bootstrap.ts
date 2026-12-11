import {
  AponiaError,
  HttpAdapterHost,
  Logger,
  LOGGER,
  NOOP_LOGGER,
  Reflector,
  Scope,
  VIEW_ENGINE,
  getDeprecationMetadata,
  getMessagePatternMetadata,
  getTokenName,
  joinPaths,
  notifySystemLogger,
  provideClass,
  provideFactory,
  provideValue,
  type ClassToken,
  type ControllerDefinition,
  type EnhancerMetadata,
  type LoggerService,
  type MiddlewareConsumer,
  type ModuleDefinition,
  type MountedRoute,
  type RouteContext,
  type Token,
  type ViewEngine,
} from "@aponiajs/common";
import {
  compileStaticDispatchTable,
  createContainer,
  resolveApplicationPipe,
  resolveApplicationPipes,
  resolvePipe,
} from "@aponiajs/core";
import { Elysia, type AnyElysia } from "elysia";
import { websocket } from "elysia/websocket";
import {
  isElysiaController,
  registerElysiaControllerRoutes,
} from "../controllers/controller-definition.ts";
import {
  collectEnhancerDeclarations,
  mergeResolvedEnhancers,
  resolveApplicationEnhancers,
  resolveEnhancers,
  type InterceptorPhases,
  type MountedExceptionHandling,
  type MountedRouteEnhancers,
  type ResolvedControllerEnhancers,
  type ResolvedEnhancers,
} from "../controllers/enhancer.resolver.ts";
import type { RuntimeElysiaController } from "../interfaces/controller.interface.ts";
import {
  createDefaultExceptionFilter,
  reportThroughLogger,
} from "../exceptions/default-exception.filter.ts";
import { createMiddlewareConsumer } from "@aponiajs/core";
import { mountMiddleware } from "../middleware/middleware-pipeline.ts";
import { compileModuleInMemoryAsync } from "../compiler/in-memory-compiler.ts";
import { normalizeRoutePrefix } from "@aponiajs/common";
import { provideHttpAdapterHost, type ResolvedPipe } from "@aponiajs/common";
import { isModuleDefinition } from "../modules/module-compiler.ts";
import type { AponiaRootModule } from "@aponiajs/common";
import { selectRootModuleDescriptor } from "@aponiajs/common";
import {
  applyPlatformModules,
  PLATFORM_ADAPTER_HOST,
  type RequestContextRegistration,
} from "@aponiajs/common";
import { REQUEST_CONTEXT_REGISTRATION } from "@aponiajs/core";
import { selectInvokerArtifact } from "@aponiajs/common";
import type {
  ControllerHandlerFactory,
  RouteViewRenderer,
} from "../interfaces/route-compiler.interface.ts";
import { registerCompiledElysiaRoutes } from "../routing/route-compiler.ts";
import { expectsContextArgument } from "../routing/route-handler-compiler.ts";
import {
  compileWebSocketGateways,
  registerWebSocketGateways,
} from "../websockets/websocket.gateway.ts";
import { aponiaVersion } from "../version.ts";
import {
  ApplicationReadiness,
  compileHealthProbes,
  mountHealthProbes,
} from "./application-health.ts";
import { BOOT_DIAGNOSTICS, createBootDiagnosticsRef } from "@aponiajs/common";
import { APPLICATION_CONTAINER, createApplicationContainerRef } from "@aponiajs/core";
import { attachApplicationContainer, publishApplicationOnStore } from "./application-container.ts";
import {
  attachApplicationDiagnostics,
  createApplicationDiagnostics,
} from "./application-diagnostics.ts";
import type { AponiaCallbackRouteDiagnostics } from "../interfaces/application-diagnostics.interface.ts";
import type { ApplicationBootstrapResult } from "../interfaces/application-bootstrap.interface.ts";
import type {
  AponiaApplicationOptions,
  ConfiguredAponiaApplicationOptions,
} from "../interfaces/application.interface.ts";
import {
  normalizeStaticAssets,
  resolveApplicationHttpPolicies,
  resolveHttpPolicies,
  resolveRequestLifecycleHooks,
  assertPlatformCapabilities,
  providePlatformCapabilities,
} from "@aponiajs/common";
import {
  attachApplicationShutdown,
  collectLifecycleCalls,
  type LifecycleCall,
} from "@aponiajs/core";
import { LazyModuleLoader } from "./lazy-module-loader.ts";
import { withInertFactoryPluginModules } from "./factory-plugins.ts";
import { installVersionRouting } from "./versioning.ts";
import { mountStaticAssets } from "../routing/static-assets.ts";
import { installHttpPolicies } from "../routing/http.policy.ts";
import {
  collectMessageHandlers,
  createMicroserviceHandlerTable,
  startMicroserviceTransports,
  type MicroserviceRuntime,
} from "../microservices/microservice-runtime.ts";

export function createElysiaRoot(root: ModuleDefinition, options: AponiaApplicationOptions) {
  return new Elysia({ abortSignal: false, ...options.elysia, name: root.id });
}

/** Supplies the boot's predefined providers even when DI is compiled before HTTP exists. */
export function prepareApplicationContainer(
  root: ModuleDefinition,
  logger: LoggerService | undefined,
  nativeApplication?: AnyElysia,
) {
  const containerRef = createApplicationContainerRef();
  const diagnosticsRef = createBootDiagnosticsRef();
  const httpAdapterHost =
    nativeApplication === undefined ? new HttpAdapterHost<AnyElysia>() : undefined;
  let activeLogger = logger;
  let injectedLogger = logger ?? NOOP_LOGGER;
  if (httpAdapterHost !== undefined && logger === undefined) {
    injectedLogger = Object.freeze<LoggerService>({
      log: (...args) => activeLogger?.log(...args),
      fatal: (...args) => activeLogger?.fatal(...args),
      error: (...args) => activeLogger?.error(...args),
      warn: (...args) => activeLogger?.warn(...args),
      debug: (...args) => activeLogger?.debug?.(...args),
      verbose: (...args) => activeLogger?.verbose?.(...args),
    });
  }
  const container = createContainer(root, [
    provideValue(APPLICATION_CONTAINER, containerRef),
    provideValue(BOOT_DIAGNOSTICS, diagnosticsRef),
    // Keep the compile-time reference usable without caching it for later injections.
    httpAdapterHost === undefined
      ? provideValue(LOGGER, injectedLogger)
      : provideFactory(LOGGER, [], () => injectedLogger, { scope: Scope.TRANSIENT }),
    provideValue(LazyModuleLoader, new LazyModuleLoader(logger)),
    provideValue(
      PLATFORM_ADAPTER_HOST,
      Object.freeze({
        platform: "elysia",
        get nativeApplication() {
          return nativeApplication;
        },
      }),
    ),
    providePlatformCapabilities({
      platform: "elysia",
      capabilities: ["http", "websockets", "streaming", "multipart", "backgroundWork"],
    }),
    provideClass(Reflector, []),
    httpAdapterHost === undefined
      ? provideHttpAdapterHost()
      : provideValue(HttpAdapterHost, httpAdapterHost),
  ]);
  containerRef.current = container;
  return {
    container,
    diagnosticsRef,
    get logger() {
      return activeLogger;
    },
    bindLogger(applicationLogger: LoggerService | undefined) {
      activeLogger = applicationLogger;
      injectedLogger = applicationLogger ?? NOOP_LOGGER;
    },
    bindNativeApplication(application: AnyElysia) {
      nativeApplication = application;
      httpAdapterHost?.setHttpAdapter(application);
      diagnosticsRef.current = undefined;
      attachApplicationContainer(application, container);
    },
  };
}

interface PreparedApplicationMount {
  readonly prepared: ReturnType<typeof prepareApplicationContainer>;
  readonly nativeApplication: ReturnType<typeof createElysiaRoot>;
  readonly recordConstructedController: (
    module: ModuleDefinition,
    controller: ControllerDefinition,
  ) => void;
  readonly beginLifecycle: () => void;
}

/**
 * Compile and mount one Aponia module graph onto a native Elysia instance.
 *
 * @internal
 */
export async function bootstrapAponiaApplication(
  rootModule: AponiaRootModule,
  options: AponiaApplicationOptions | ConfiguredAponiaApplicationOptions<AnyElysia> = {},
  mount?: PreparedApplicationMount,
): Promise<ApplicationBootstrapResult> {
  const logger = createSystemLogger(options.logger);
  mount?.prepared.bindLogger(logger);
  if (logger !== undefined) {
    notifySystemLogger(logger);
  }
  logger?.log("Starting Aponia application...", "AponiaFactory");

  // Resolved before anything mounts, so an invalid prefix fails the boot
  // rather than the first request.
  const prefix = normalizeRoutePrefix(options.prefix);

  // Resolved once, before any controller mounts, so a refused artifact costs a
  // single log line rather than one lookup per controller. The decision is kept
  // whole, because a boot has to be able to say not only that it compiled its
  // own binding but why the artifact could not supply one.
  const invokerSelection = selectInvokerArtifact(options.invokers, aponiaVersion, logger);

  // The generated descriptors are the whole module graph, so the root is chosen
  // once, before anything is compiled: a refused artifact leaves the application
  // it named in place. The selection carries the artifact's own release stamp,
  // which is what the record publishes below: "an artifact supplied this graph"
  // and "the release that wrote it" are two different facts, and only the
  // selector can state the second.
  const rootSelection = selectRootModuleDescriptor(
    options.descriptors,
    rootModule,
    aponiaVersion,
    logger,
  );
  const loweredRootModule =
    mount?.prepared.container.graph.root ??
    (await compileModuleInMemoryAsync(rootSelection.rootModule));
  // The factory's own plugins join the graph as inert modules, so inspection
  // and Devtools name what the option mounted without mounting any plugin a
  // second time. A prepared application already compiled its container before
  // the option was known, so its graph keeps the root it was prepared with.
  const compiledRootModule =
    mount?.prepared === undefined
      ? withInertFactoryPluginModules(loweredRootModule, options.plugins)
      : loweredRootModule;
  // Which graph served the application is decided by the shape of the root the
  // selector resolved, never by re-reading the artifact: a descriptor is data
  // the container compiles as it stands, while a class and a dynamic module both
  // have their decorators read and lowered, so both are the decorated path.
  const graph: "declared" | "decorated" = isModuleDefinition(rootSelection.rootModule)
    ? "declared"
    : "decorated";
  // The native host is injectable before the first provider initializes.
  const baseApplication = mount?.nativeApplication ?? createElysiaRoot(compiledRootModule, options);
  const prepared =
    mount?.prepared ?? prepareApplicationContainer(compiledRootModule, logger, baseApplication);
  const { container, diagnosticsRef } = prepared;
  // Refused before anything mounts: a registration that needs a capability this
  // platform does not have must not leave a half-mounted application.
  assertPlatformCapabilities(container);
  prepared.bindNativeApplication(baseApplication);
  // The root may import a module that imports `RequestContextModule` without
  // re-exporting the service — `AuthModule` and `TenantModule` do. Root
  // visibility alone would leave the ambient accessor unset, so a request-scoped
  // provider could not resolve even though the service exists in the graph.
  const requestContext = locateRequestContextRegistration(container);
  if (requestContext !== undefined) {
    container.setRequestContextAccessor(
      () => requestContext.service.current(),
      (context) => requestContext.service.isActive(context),
    );
  }
  const webSocketGateways = compileWebSocketGateways(container.graph.modules);
  // Elysia 2 carries no WebSocket support in its core entrypoint: `.ws()` throws
  // while the router builds unless the `websocket` capability is mounted first.
  // It is mounted here, before the plugin and module passes, because a native
  // plugin may register a WebSocket route of its own — the very routes the
  // collision check exists for — and that registration throws the same way.
  if (webSocketGateways.length > 0) {
    baseApplication.use(websocket());
  }
  const configureNative = "configureNative" in options ? options.configureNative : undefined;
  const nativeApplication = configureNative ? configureNative(baseApplication) : baseApplication;
  if (nativeApplication !== baseApplication) {
    throw new AponiaError(
      "INVALID_NATIVE_APPLICATION",
      "configureNative must return the Elysia application it receives.",
    );
  }

  // The neutral request-context registration is installed as Elysia's own
  // request-phase hook, so the same module works on this platform and on the
  // native kernel platforms.
  if (requestContext !== undefined) {
    nativeApplication.onRequest((rawContext: unknown) => {
      const { request, set } = rawContext as {
        readonly request: Request;
        readonly set: { headers: Record<string, string> };
      };
      requestContext.enter(request, (name, value) => {
        set.headers[name] = value;
      });
    });
    baseApplication.onAfterResponse("global", (rawContext: unknown) => {
      const { request } = rawContext as { readonly request: Request };
      requestContext.release(request);
      return undefined;
    });
  }

  // The probes an application asked for are mounted here, before its own plugins
  // and before any controller, because nothing a probe answers depends on the
  // graph: the flag they read is this boot's own, so the earliest point an
  // application can serve is also the earliest one they can. The plan is
  // compiled against the already-compiled graph first, and that refusal is this
  // option's only failure — a boot with the option absent does nothing here at
  // all.
  //
  // A plugin that mounts a route at a probe's path through `use()` stays outside
  // that refusal, exactly as it is outside the compile-time uniqueness check:
  // a plugin mounts beside the graph, and Elysia answers a repeated path from
  // whichever registration it resolves.
  //
  // The fact they report lives on this boot rather than in the container,
  // because the shutdown plan below is what flips it and the plan is the boot's
  // own. Readiness starts at `pass`: a request can only reach the probe once the
  // application is listening, and nothing listens before the boot returns.
  const readiness = new ApplicationReadiness();
  const healthProbes = compileHealthProbes(compiledRootModule, options.health);
  if (healthProbes) {
    mountHealthProbes(nativeApplication, readiness, healthProbes);
  }

  // Static files answer before plugins, middleware, and controllers: an asset
  // is fetched without the application's credentials, so nothing the
  // application declares may sit in front of it.
  mountStaticAssets(nativeApplication, normalizeStaticAssets(options.staticAssets));

  // The application's own plugins mount here, beside the module-graph pass and
  // for the same reason: a plugin contributes routes and request context, so it
  // is in place before any controller mounts beside it. They mount first
  // because the application named them, and both hook phases run in mount
  // order, so a hook they declare runs before one a module's plugin declares.
  // Nothing resolves from the container on this path — an entry is the plugin
  // value itself, not a token — so no entry can fail the boot, and one that is
  // `undefined` mounts nothing at all.
  for (const plugin of options.plugins ?? []) {
    if (plugin === undefined) {
      continue;
    }
    nativeApplication.use(plugin);
  }

  const { consumer: middlewareConsumer, getConfigs: getMiddlewareConfigs } =
    createMiddlewareConsumer();

  for (const module of container.graph.modules) {
    await container.initializeModuleAsync(module);
    if (typeof module.configure === "function") {
      module.configure(middlewareConsumer);
    } else if (
      module.moduleClass !== undefined &&
      typeof (module.moduleClass.prototype as { configure?: unknown })?.configure === "function"
    ) {
      let moduleInstance: { configure?: (consumer: MiddlewareConsumer) => void };
      try {
        moduleInstance = container.get(module.moduleClass) as {
          configure?: (consumer: MiddlewareConsumer) => void;
        };
      } catch {
        moduleInstance = Reflect.construct(module.moduleClass, []) as {
          configure?: (consumer: MiddlewareConsumer) => void;
        };
      }
      moduleInstance.configure?.(middlewareConsumer);
    }
    logger?.log(`${module.id} dependencies initialized`, "InstanceLoader");
  }

  // The application's policies and every package's contributions are installed
  // once the provider pass has run: an asynchronous registration's policy is a
  // factory result, and the synchronous policy compile reads the cached value.
  // A `wrap` covers `handle`, `listen`, and the native instance, so installing
  // it here still reaches every request.
  const requestLifecycleHooks = resolveRequestLifecycleHooks(container);
  const recordMatchedRoutes = requestLifecycleHooks.length > 0;
  const applicationHttpPolicies = resolveApplicationHttpPolicies({
    ...(options.cors === undefined ? {} : { cors: options.cors }),
    ...(options.securityHeaders === undefined ? {} : { securityHeaders: options.securityHeaders }),
    ...(options.etag === undefined ? {} : { etag: options.etag }),
    ...(options.compression === undefined ? {} : { compression: options.compression }),
  });
  const pluginHttpPolicies = resolveHttpPolicies(container);
  installHttpPolicies(nativeApplication, {
    policies: applicationHttpPolicies,
    pluginPolicies: pluginHttpPolicies,
    hooks: requestLifecycleHooks,
  });

  // Every package's declared platform is checked before the first mount, and
  // the selected native mount runs before middleware and controllers, exactly
  // where a plugin module's `use()` used to.
  const routesBeforePlatformModules = nativeApplication.routes.length;
  const nativeEvents = nativeApplication as unknown as {
    readonly event?: { readonly request?: readonly unknown[] };
  };
  const requestHooksBeforePlatformModules = nativeEvents.event?.request?.length ?? 0;
  await applyPlatformModules(container, nativeApplication, "elysia");
  const hasPlatformModules =
    nativeApplication.routes.length > routesBeforePlatformModules ||
    (nativeEvents.event?.request?.length ?? 0) > requestHooksBeforePlatformModules;

  const middlewareConfigs = getMiddlewareConfigs();
  mountMiddleware(nativeApplication, middlewareConfigs, container, prefix);

  // The global enhancers are the application's own declaration, so they resolve
  // once, through the root module, rather than per controller: one instance
  // serves every route whatever module it was mounted from, and a class the root
  // cannot reach fails the boot here with the same MISSING_PROVIDER a missing
  // dependency raises. Resolution waits for the pass above so that a global
  // enhancer is constructed after the providers it may depend on, and it happens
  // whether or not any controller mounts: an application that declares a global
  // enhancer it cannot resolve is refused at boot, not at its first request.
  // The declaration is kept as data beside the resolution it lowers into,
  // because the boot's record publishes it: a plan states what its route
  // declares, and the declaration is the other half of the hook a route runs.
  const globalEnhancerDeclarations: EnhancerMetadata = Object.freeze({
    guards: Object.freeze([...(options.guards ?? [])]),
    interceptors: Object.freeze([...(options.interceptors ?? [])]),
    filters: Object.freeze([...(options.filters ?? [])]),
  });
  const declaredGlobalEnhancers: ResolvedControllerEnhancers = resolveEnhancers(
    container,
    container.graph.root,
    globalEnhancerDeclarations,
  );
  // The application-level tokens are a second way to state the same thing, so
  // they resolve from the root and merge after the options, before any
  // controller's own declarations. A class both scopes name resolves to one
  // instance, which the merge deduplicates by identity.
  const applicationEnhancers = resolveApplicationEnhancers(container);
  const globalEnhancers: ResolvedEnhancers = mergeResolvedEnhancers(
    declaredGlobalEnhancers,
    applicationEnhancers,
  );
  const globalHalves = new Map<ClassToken<unknown>, InterceptorPhases>([
    ...declaredGlobalEnhancers.halves,
    ...applicationEnhancers.halves,
  ]);
  const globalPipes = Object.freeze([
    ...(options.pipes ?? []).map((pipe) => resolveApplicationPipe(pipe, container)),
    ...resolveApplicationPipes(container),
  ]);

  // The Problem Details mapping every route carries last is built once, from
  // the logger this boot reports on, and travels with each mount beside the
  // global enhancers: a route's `error` array is assembled while it mounts, so
  // this is the only place a boot's own mapping exists. The logger travels with
  // it because the wrapper around each declared filter reports a filter that
  // threw where an application reads its logs, and it has nowhere else to.
  //
  // The map is created here, beside the exception handling it belongs to,
  // because it is that mapping's own record: the `Response` the mapping answers
  // with is not on the after-response context, so the exception it decided on is
  // readable afterwards only where it wrote it down. It is one boot's — a
  // second boot creates a second map — and it is published on the boot record
  // below rather than frozen into it, because it keeps receiving the exceptions
  // the mapping answers.
  const mappedExceptions = new WeakMap<Request, string>();
  const exceptionHandling: MountedExceptionHandling = Object.freeze({
    defaultFilter: createDefaultExceptionFilter(logger, mappedExceptions),
    logger,
  });

  // The facts the record publishes that are not readable afterwards, so the
  // mounts that decide them collect them here. Which property keys a supplied
  // invoker bound is settled one route at a time while the route registers, a
  // callback's routes are named by the callback that mounted them, which no
  // entry of the mounted table remembers, and the halves an interceptor class
  // implements are legible only while the instance that implements them is in
  // hand — a half declared as a class field is an own property of that instance
  // and the token a plan carries never states it.
  const generatedInvokers = new Map<Token<unknown>, ReadonlySet<string | symbol>>();
  const callbackRoutes: AponiaCallbackRouteDiagnostics[] = [];
  const mountedRoutesForStaticDispatch: MountedRoute[] = [];
  const interceptorHalves = new Map<ClassToken<unknown>, InterceptorPhases>();
  const messageHandlers = createMicroserviceHandlerTable();
  let microserviceRuntime: MicroserviceRuntime | undefined;
  // The application's own declaration resolves first, so it is collected first.
  // Both scopes merge into one map because a class declares one set of halves
  // wherever it is named: a class resolved at both scopes contributes the same
  // two booleans twice, so the later merge overwrites an identical value rather
  // than correcting an earlier one, and no guard is needed to say so.
  collectInterceptorPhases(interceptorHalves, globalHalves);

  for (const module of container.graph.modules) {
    const moduleUsesViews = module.controllers.some((controller) => {
      const compiled = (controller as RuntimeElysiaController).compiledRoutes;
      return compiled?.some((route) => route.view !== undefined) === true;
    });
    const viewRenderer: RouteViewRenderer | undefined = moduleUsesViews
      ? createViewRenderer(container.resolveModuleProvider(module, VIEW_ENGINE) as ViewEngine)
      : undefined;
    for (const controller of module.controllers) {
      if (!isElysiaController(controller)) {
        const controllerName = getTokenName(controller.token);
        throw new AponiaError(
          "UNSUPPORTED_CONTROLLER",
          `Controller "${controllerName}" is not supported by the Elysia platform.`,
          { module: module.id, controller: controllerName },
        );
      }

      const requestScoped = container.controllerScope(module, controller) === "request";
      if (requestScoped && options.strictCodegen === true) {
        throw new AponiaError(
          "UNSAFE_CODE_GENERATION",
          `Request-scoped controller "${getTokenName(controller.token)}" cannot use a generated invoker and strict code generation is enabled.`,
          { module: module.id, controller: getTokenName(controller.token) },
        );
      }
      // A request-scoped controller is constructed per request, so the mount
      // reads its handlers from the class and resolves the instance later. A
      // callback-registered controller carries no compiled plan for that
      // resolution to bind, and a message handler closes over one instance no
      // request owns.
      if (requestScoped) {
        if (
          typeof controller.registerRoutes !== "function" ||
          controller.compiledRoutes === undefined
        ) {
          throw new AponiaError(
            "INVALID_CONTROLLER",
            `Request-scoped controller "${getTokenName(controller.token)}" must declare its routes as a compiled plan; a registration callback needs one instance.`,
            { module: module.id, controller: getTokenName(controller.token) },
          );
        }
        if (getMessagePatternMetadata(controller.useClass.prototype).size > 0) {
          throw new AponiaError(
            "INVALID_CONTROLLER",
            `Request-scoped controller "${getTokenName(controller.token)}" declares message patterns, which run outside any request context.`,
            { module: module.id, controller: getTokenName(controller.token) },
          );
        }
      }

      const resolveInstance = requestScoped
        ? (context: RouteContext) =>
            container.instantiateController(module, controller, container.httpRequestScope(context))
        : undefined;
      const instance = requestScoped
        ? controller.useClass.prototype
        : container.instantiateController(module, controller);
      if (!requestScoped) {
        mount?.recordConstructedController(module, controller);
        collectMessageHandlers(messageHandlers, controller, instance);
      }
      // Every enhancer this controller's routes declare is resolved here, while
      // the controller mounts: an undeclared or unreachable class fails the
      // mount with the same MISSING_PROVIDER a missing dependency raises, and
      // each distinct class is resolved once however many routes name it.
      const resolvedEnhancers = resolveEnhancers(
        container,
        module,
        collectEnhancerDeclarations(controller.compiledRoutes ?? []),
      );
      collectInterceptorPhases(interceptorHalves, resolvedEnhancers.halves);
      // The two resolutions travel together from here: every path this
      // controller's routes mount through carries both, which is what makes a
      // global enhancer reach a route mounted through any of them.
      const mountedEnhancers: MountedRouteEnhancers = Object.freeze({
        global: globalEnhancers,
        controller: resolvedEnhancers,
        exceptionHandling,
      });
      if (typeof controller.registerRoutes === "function") {
        const routeStart = nativeApplication.routes.length;
        const generatedKeys = registerControllerRoutes(
          controller,
          nativeApplication,
          instance,
          requestScoped ? undefined : invokerSelection.invokers,
          mountedEnhancers,
          !requestScoped && options.strictCodegen === true,
          viewRenderer,
          globalPipes,
          resolveInstance,
          prefix,
          recordMatchedRoutes,
          options.allowDecoratedFallback === true,
          logger,
        );
        // The table grew by exactly the routes this controller mounted, which is
        // the slice the boot reports on `RoutesResolver` and the only observation
        // of a callback's own routes that names their controller.
        const mountedRoutes = nativeApplication.routes.slice(routeStart);
        logControllerRoutes(logger, controller, mountedRoutes);
        if (controller.compiledRoutes === undefined) {
          collectCallbackRoutes(callbackRoutes, module.id, controller, mountedRoutes);
        } else {
          const controllerDeprecation =
            controller.useClass === undefined
              ? undefined
              : getDeprecationMetadata(controller.useClass);
          for (const route of controller.compiledRoutes) {
            if (generatedKeys?.has(route.propertyKey) === true) {
              continue;
            }
            if (route.declaredReturnKind !== "synchronous") {
              continue;
            }
            if (
              controllerDeprecation !== undefined ||
              (controller.useClass !== undefined &&
                getDeprecationMetadata(controller.useClass.prototype, route.propertyKey) !==
                  undefined)
            ) {
              continue;
            }
            const callableHandler = (instance as Record<PropertyKey, unknown>)[route.propertyKey];
            if (
              typeof callableHandler !== "function" ||
              expectsContextArgument(
                callableHandler as (...arguments_: unknown[]) => unknown,
                route.declaredParameterCount,
              )
            ) {
              continue;
            }
            const mountPath = prefix === "" ? route.path : joinPaths(prefix, route.path);
            const resolvedRouteEnhancers = resolvedEnhancers.forRoute(route.enhancers);
            mountedRoutesForStaticDispatch.push({
              route: (mountPath === route.path
                ? route
                : Object.freeze({ ...route, path: mountPath })) as unknown as MountedRoute["route"],
              controller: (controller.useClass ??
                controller.token) as unknown as MountedRoute["controller"],
              instance,
              ...(resolveInstance === undefined ? {} : { resolveInstance }),
              guards: [...globalEnhancers.guards, ...resolvedRouteEnhancers.guards],
              interceptors: [
                ...globalEnhancers.interceptors,
                ...resolvedRouteEnhancers.interceptors,
              ],
              filters: [
                ...resolvedRouteEnhancers.filters,
                ...globalEnhancers.filters,
              ] as unknown as MountedRoute["filters"],
              pipes: [...globalPipes, ...(route.pipes ?? []).map((p) => resolvePipe(p))],
            });
          }
          if (generatedKeys !== undefined) {
            generatedInvokers.set(controller.token, generatedKeys);
          }
        }
        continue;
      }

      const plugin = Reflect.apply(controller.buildPlugin, undefined, [instance]);
      if (!(plugin instanceof Elysia)) {
        throw new AponiaError(
          "INVALID_CONTROLLER",
          `Controller "${getTokenName(controller.token)}" did not build an Elysia plugin.`,
          { module: module.id, controller: getTokenName(controller.token) },
        );
      }

      const pluginRouteStart = nativeApplication.routes.length;
      logControllerRoutes(logger, controller, plugin.routes);
      nativeApplication.use(plugin);
      collectCallbackRoutes(
        callbackRoutes,
        module.id,
        controller,
        nativeApplication.routes.slice(pluginRouteStart),
      );
    }
  }

  // The graph is instantiated — providers in the first pass, controllers in the
  // second — and the modules now initialize in the order `graph.modules` already
  // holds them, which is post-order, so a module that imports another runs after
  // it. The hooks do not interleave with instantiation: every module's providers
  // and controllers exist before the first hook runs, so what this orders is
  // modules rather than isolating one.
  mount?.beginLifecycle();
  for (const call of collectLifecycleCalls(container, "onModuleInit", {
    includeController: isElysiaController,
  })) {
    await call();
  }
  // A plugin starts after its host module initialized and before the
  // application bootstrap pass, so its start work never runs against a
  // module still resolving and never after the application is listening.
  for (const call of collectLifecycleCalls(container, "onPluginInit", {
    includeController: isElysiaController,
  })) {
    await call();
  }

  // The shutdown plan is collected once, while the container holds every
  // instance, and handed to the wrapper through the symbol seam below. Reading
  // it here rather than from the container later means `close()` needs no
  // container: an application the boot did not produce reads as `undefined` and
  // keeps the behaviour it has today.
  const beforeShutdown = collectLifecycleCalls(container, "beforeApplicationShutdown", {
    includeController: isElysiaController,
    reverseModules: true,
  });
  // A plugin stops before the modules that host it, so its teardown never runs
  // against a module already destroyed.
  const pluginDestroy = collectLifecycleCalls(container, "onPluginDestroy", {
    includeController: isElysiaController,
    reverseModules: true,
  });
  const moduleDestroy = collectLifecycleCalls(container, "onModuleDestroy", {
    includeController: isElysiaController,
    reverseModules: true,
  });
  const applicationShutdown = collectLifecycleCalls(container, "onApplicationShutdown", {
    includeController: isElysiaController,
    reverseModules: true,
  });

  // Each group of stopping hooks runs once per boot, and a second caller joins the
  // group already running rather than starting another — teardown hooks are not
  // idempotent, and a pool closed twice is the defect this seam exists to prevent.
  //
  // The stop is deliberately not in a group. A `close()` that ran before the
  // application listened must not make a later one a no-op: the server would stay
  // bound and outlive the call that was supposed to end it. Stopping an
  // application with no server costs nothing, so the stop is asked for every time.
  let beforeShutdownDone: Promise<void> | undefined;
  let afterStopDone: Promise<void> | undefined;

  attachApplicationShutdown(
    nativeApplication,
    async (closeActiveConnections = true, signal?: string) => {
      // Before the first hook, and before anything has had a chance to observe a
      // half-torn-down graph: this is what makes the readiness probe the signal an
      // orchestrator drains by, rather than a report written once the drain is
      // already over. It is stated on every call and not only the first, because
      // the flip is idempotent by nature and reading it from the memoised group
      // below would make it depend on which caller arrived first.
      readiness.markShuttingDown();
      beforeShutdownDone ??= runShutdownHooks(beforeShutdown, logger, signal);
      await beforeShutdownDone;

      if (nativeApplication.server) {
        await nativeApplication.stop(closeActiveConnections);
      }

      afterStopDone ??= (async () => {
        await microserviceRuntime?.close();
        await runShutdownHooks(pluginDestroy, logger);
        await runShutdownHooks(moduleDestroy, logger);
        await runShutdownHooks(applicationShutdown, logger, signal);
      })();
      await afterStopDone;
    },
  );

  // The boot's own record, attached to the application it returns: which root
  // the container compiled, what it decided about the invoker artifact, which
  // release supplied each artifact it adopted, the compiled root, every plan the
  // controllers mounted from with the binding that serves it, the routes a
  // callback added, and the application's own enhancer declaration. Those are
  // the facts a consumer cannot recover from the mounted application — a route
  // keeps its method and path, never the module, the controller, or the property
  // key that declared it — and the record is attached here, once the container
  // holds every plan, rather than after the gateway work, which mounts through
  // its own path.
  const bootDiagnostics = createApplicationDiagnostics({
    framework: aponiaVersion,
    logger,
    graph,
    invokers: {
      accepted: invokerSelection.invokers !== undefined,
      reason: invokerSelection.reason,
    },
    artifacts: {
      invokers: invokerSelection.builtBy,
      descriptors: rootSelection.builtBy,
    },
    rootModule: compiledRootModule,
    modules: container.graph.modules,
    generatedInvokers,
    callbackRoutes,
    globalEnhancers: globalEnhancerDeclarations,
    mappedExceptions,
    interceptorHalves,
  });
  attachApplicationDiagnostics(nativeApplication, bootDiagnostics);
  diagnosticsRef.current = Object.freeze({
    framework: bootDiagnostics.framework,
    graph: bootDiagnostics.graph,
    rootModule: bootDiagnostics.rootModule,
    modules: container.graph.modules,
    routes: bootDiagnostics.routes.map((entry) =>
      Object.freeze({
        module: entry.module,
        controller: entry.controller,
        route: entry.route,
        source: entry.source,
      }),
    ),
    callbackRoutes: bootDiagnostics.callbackRoutes,
    globalEnhancers: bootDiagnostics.globalEnhancers,
    interceptorHalves: bootDiagnostics.interceptorHalves,
    artifacts: bootDiagnostics.artifacts,
    invokers: bootDiagnostics.invokers,
    mappedExceptions: bootDiagnostics.mappedExceptions,
  }) as never;
  attachApplicationContainer(nativeApplication, container);
  // The application published on its own store, beside the two instance seams
  // above and for the caller that holds neither: a plugin answering a request is
  // handed Elysia's `store` and never the instance, and `onStart` does not run
  // for an application that never listens.
  publishApplicationOnStore(nativeApplication);

  await nativeApplication.modules;
  await registerWebSocketGateways(nativeApplication, container, webSocketGateways);
  for (const gateway of webSocketGateways) {
    logger?.log(`${gateway.gatewayName} {${gateway.path}}:`, "WebSocketsController");
    for (const handler of gateway.handlers) {
      logger?.log(`Subscribed to "${handler.event}" message`, "WebSocketsController");
    }
  }

  await nativeApplication.modules;

  // Header and media-type negotiation is a fetch wrapper over the versioned
  // mounts; it is installed after every route exists and before anything can
  // listen, so the table is complete and handle() behaves the same way.
  installVersionRouting(nativeApplication, container.graph.modules, options.versioning, prefix);

  // Once, after every route and gateway is mounted and no further plugin work is
  // pending: a hook that needs the whole graph — a scheduler, a migration check,
  // a cache warm — has one place to stand, and it is before anything can listen.
  for (const call of collectLifecycleCalls(container, "onApplicationBootstrap", {
    includeController: isElysiaController,
  })) {
    await call();
  }

  // Transports connect last: every provider and controller exists, the
  // application bootstrap hooks have run, and no route is half-mounted, so the
  // first message a broker holds can never reach an incomplete graph.
  microserviceRuntime = await startMicroserviceTransports(
    options.microservices,
    messageHandlers,
    logger,
  );

  const staticDispatch = compileStaticDispatchTable(mountedRoutesForStaticDispatch, {
    enabled: options.fastDispatch,
    hasNativePlugins:
      hasPlatformModules ||
      (options.plugins ?? []).some((p) => p !== undefined) ||
      callbackRoutes.length > 0 ||
      webSocketGateways.length > 0 ||
      configureNative !== undefined,
    hasMiddleware: middlewareConfigs.length > 0,
    hasHttpPolicies: applicationHttpPolicies !== undefined || pluginHttpPolicies.length > 0,
    hasRequestHooks: requestLifecycleHooks.length > 0,
    hasVersioning: options.versioning !== undefined,
    hasRequestContext: requestContext !== undefined,
    hasStaticAssets: options.staticAssets !== undefined,
    globalPipesCount: globalPipes.length,
    logger,
    onError: (error, request) => {
      if (
        error !== null &&
        typeof error === "object" &&
        "status" in error &&
        "response" in error &&
        typeof (error as { readonly status: unknown }).status === "number"
      ) {
        const statusError = error as unknown as {
          readonly status: number;
          readonly response: unknown;
        };
        if (statusError.response instanceof Response) {
          return statusError.response;
        }
        return typeof statusError.response === "string"
          ? new Response(statusError.response, { status: statusError.status })
          : Response.json(statusError.response, { status: statusError.status });
      }
      return exceptionHandling.defaultFilter?.({
        error,
        request,
        set: { headers: {} },
      } as unknown as Parameters<NonNullable<typeof exceptionHandling.defaultFilter>>[0]) as
        | Response
        | undefined;
    },
  });

  return Object.freeze({
    nativeApplication,
    logger,
    ...(requestContext === undefined
      ? {}
      : { releaseRequest: (request: Request) => requestContext.release(request) }),
    ...(staticDispatch === undefined ? {} : { staticDispatch }),
  });
}

/**
 * Runs shutdown hooks in order, reporting a failure and carrying on.
 *
 * A pool that refuses to close must not be able to keep every other pool open,
 * and `close()` may not become a call that cannot complete, so each failure is
 * reported where an application reads its logs and the next hook still runs.
 * This is a failure-reporting call site and goes through the same guarded seam
 * the default mapping does.
 */
/** @internal */
export async function runShutdownHooks(
  calls: readonly LifecycleCall[],
  logger: LoggerService | undefined,
  signal?: string,
): Promise<void> {
  for (const call of calls) {
    try {
      await call(signal);
    } catch (error) {
      reportThroughLogger(logger, error, "ApplicationShutdown");
    }
  }
}

/**
 * Adds one scope's interceptor halves to the boot's own collection.
 *
 * A class declares one set of halves wherever it is named, so a class resolved
 * both globally and on a route's own list contributes the same two booleans
 * twice: this overwrites an identical value rather than resolving a conflict,
 * which is why nothing here compares the two. The collection is the boot's
 * working map rather than a record field — the record copies it, once every
 * mount that writes into it is done.
 */
function collectInterceptorPhases(
  collected: Map<ClassToken<unknown>, InterceptorPhases>,
  halves: ReadonlyMap<ClassToken<unknown>, InterceptorPhases>,
): void {
  for (const [token, declared] of halves) {
    collected.set(token, declared);
  }
}

/**
 * Registers one controller on the root application, preferring build-time
 * generated invokers when the artifact supplied factories for its token.
 *
 * A controller whose descriptor carries a compiled plan is mounted from that
 * plan, which is the one place the enhancers resolved for this controller exist:
 * a plan's hooks are built while it mounts, and nothing else can state them. It
 * returns the property keys a supplied invoker bound, which is the mount's own
 * decision, and `undefined` for a controller mounted through its registration
 * callback — the path that compiles no plan and consults no invoker. A
 * controller without one mounts through the callback it was defined with, and
 * that callback owns its routes' hooks.
 */
function registerControllerRoutes(
  controller: RuntimeElysiaController,
  application: Elysia,
  instance: unknown,
  invokers: ReadonlyMap<ClassToken<unknown>, ControllerHandlerFactory> | undefined,
  mountedEnhancers: MountedRouteEnhancers,
  strictCodegen: boolean,
  viewRenderer: RouteViewRenderer | undefined,
  globalPipes: readonly ResolvedPipe[],
  instanceResolver?: (context: RouteContext) => unknown,
  prefix = "",
  recordMatchedRoutes = false,
  allowDecoratedFallback = false,
  logger?: LoggerService,
): ReadonlySet<string | symbol> | undefined {
  const compiledRoutes = controller.compiledRoutes;
  if (!compiledRoutes) {
    registerElysiaControllerRoutes(controller, application, instance);
    return undefined;
  }

  // Elysia controllers are always class-backed, which is what makes the token
  // safe as a minification-proof key.
  const controllerToken = controller.token as ClassToken<unknown>;
  // A generated invoker closes over one controller instance, so a request-scoped
  // controller mounts from the platform's own compilation instead.
  const createInvokers =
    instanceResolver === undefined ? invokers?.get(controllerToken) : undefined;
  return registerCompiledElysiaRoutes(
    application,
    controllerToken,
    instance,
    compiledRoutes,
    mountedEnhancers,
    createInvokers?.(instance as never),
    strictCodegen,
    viewRenderer,
    globalPipes,
    instanceResolver,
    prefix,
    recordMatchedRoutes,
    allowDecoratedFallback,
    logger,
  );
}

function createViewRenderer(engine: ViewEngine): RouteViewRenderer {
  return (template, data, options) =>
    engine.render(
      template,
      (typeof data === "object" && data !== null ? data : { value: data }) as Record<
        string,
        unknown
      >,
      options,
    );
}

/**
 * Records the routes one controller's own callback added to the mounted table.
 *
 * The callback built them from its instance and registered them itself, so the
 * platform compiled no plan and the table keeps no trace of the class property
 * that served them. What it does keep is the controller, through this call
 * site: the slice between the two table lengths was added by one controller of
 * one module. The binding is stated rather than reasoned about — an invoker
 * artifact substitutes handlers in the platform's own compilation, and a
 * callback registers through the native API, so no artifact reaches these
 * routes.
 */
function collectCallbackRoutes(
  routes: AponiaCallbackRouteDiagnostics[],
  moduleId: string,
  controller: RuntimeElysiaController,
  mountedRoutes: readonly { readonly method: string; readonly path: string }[],
): void {
  const controllerName = getTokenName(controller.token);
  for (const route of mountedRoutes) {
    routes.push(
      Object.freeze({
        module: moduleId,
        controller: controllerName,
        source: "compiled",
        method: String(route.method),
        path: route.path,
      }),
    );
  }
}

/** @internal */
export function createSystemLogger(
  loggerOption: AponiaApplicationOptions["logger"],
): LoggerService | undefined {
  if (loggerOption === false) {
    return undefined;
  }
  if (Array.isArray(loggerOption)) {
    return new Logger("AponiaFactory", {
      logLevels: loggerOption,
      timestamp: true,
    });
  }
  if (loggerOption) {
    return loggerOption as LoggerService;
  }

  return new Logger("AponiaFactory", { timestamp: true });
}

function logControllerRoutes(
  logger: LoggerService | undefined,
  controller: RuntimeElysiaController,
  routes: readonly { readonly method: string; readonly path: string }[],
): void {
  if (!logger) {
    return;
  }

  const controllerName = getTokenName(controller.token);
  const controllerPath = controller.path ?? inferControllerPath(routes);
  logger.log(`${controllerName} {${controllerPath}}:`, "RoutesResolver");
  for (const route of routes) {
    logger.log(
      `Mapped {${route.path}, ${String(route.method).toUpperCase()}} route`,
      "RouterExplorer",
    );
  }
}

function inferControllerPath(routes: readonly { readonly path: string }[]): string {
  const firstRoute = routes[0]?.path;
  return firstRoute ?? "/";
}

/**
 * Finds the request-context registration a module graph holds.
 *
 * Root visibility is the normal path. When a root imports a package module that
 * imports the request-context module without re-exporting the service, the
 * graph still holds it; walking the compiled modules keeps the ambient accessor
 * available for request-scoped providers. The first reachable owner wins, which
 * matches the one-registration contract `RequestContextModule.forRoot` states.
 */
function locateRequestContextRegistration(
  container: ReturnType<typeof createContainer>,
): RequestContextRegistration | undefined {
  try {
    const owner = container.graph.locate(container.graph.root, REQUEST_CONTEXT_REGISTRATION);
    return container.resolveModuleProvider(
      owner.module,
      REQUEST_CONTEXT_REGISTRATION,
    ) as RequestContextRegistration;
  } catch {
    for (const module of container.graph.modules) {
      try {
        container.graph.locate(module, REQUEST_CONTEXT_REGISTRATION);
        return container.resolveModuleProvider(
          module,
          REQUEST_CONTEXT_REGISTRATION,
        ) as RequestContextRegistration;
      } catch {
        // This module cannot reach the registration; keep looking.
      }
    }
    return undefined;
  }
}
