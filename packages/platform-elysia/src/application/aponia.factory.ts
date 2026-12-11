import type { AnyElysia } from "elysia";
import {
  collectLifecycleCalls,
  readApplicationShutdown,
  type AponiaContainer,
} from "@aponiajs/core";
import {
  diagnosticError,
  type AponiaRootModule,
  type ControllerDefinition,
  type LoggerService,
  type ModuleDefinition,
} from "@aponiajs/common";
import {
  bootstrapAponiaApplication,
  createElysiaRoot,
  prepareApplicationContainer,
  runShutdownHooks,
} from "./application-bootstrap.ts";
import type { ApplicationBootstrapResult } from "../interfaces/application-bootstrap.interface.ts";
import { AponiaApplication } from "./aponia-elysia-application.ts";
import { AponiaApplicationContext } from "./application-context.ts";
import type {
  AponiaApplicationOptions,
  ConfiguredAponiaApplicationOptions,
} from "../interfaces/application.interface.ts";
import type { ElysiaApplication } from "../interfaces/native-application.interface.ts";

/**
 * The entrypoint every Aponia application boots through.
 *
 * `create` returns the managed lifecycle facade; `createNative` returns the
 * composed Elysia instance itself for native tooling such as Eden Treaty.
 * Both share one bootstrap: logger, graph compile, Elysia creation, plugin
 * mount, controller mount, lifecycle passes.
 */
export class AponiaFactory {
  /**
   * Boots a module graph without an HTTP listener.
   *
   * Providers initialize and their lifecycle hooks run; controllers are not
   * mounted. Use it for workers, command-line tasks, and container tests.
   *
   * @param rootModule - The root class, descriptor, or descriptor artifact.
   * @param options - Logger, descriptor, and microservice options.
   * @returns The context, with `get`, `resolve`, and `close`.
   */
  static createApplicationContext(
    rootModule: AponiaRootModule,
    options: Pick<AponiaApplicationOptions, "logger" | "descriptors" | "microservices"> = {},
  ): Promise<AponiaApplicationContext> {
    return AponiaApplicationContext.create(rootModule, options);
  }

  /**
   * Bootstraps an application behind Aponia's managed lifecycle facade.
   *
   * @param rootModule - The root class, descriptor, or descriptor artifact.
   * @param options - Logger, native plugins, enhancers, artifacts, and Elysia policy.
   * @returns The application wrapper with `handle`, `listen`, `get`, and `close`.
   *
   * @example
   * ```ts
   * const application = await AponiaFactory.create(AppModule);
   * await application.listen(3000);
   * ```
   */
  static create<
    const TRootModule extends AponiaRootModule,
    const TNativeApplication extends AnyElysia,
  >(
    rootModule: TRootModule,
    options: ConfiguredAponiaApplicationOptions<TNativeApplication>,
  ): Promise<AponiaApplication<ElysiaApplication<TRootModule, TNativeApplication>>>;
  static create<const TRootModule extends AponiaRootModule>(
    rootModule: TRootModule,
    options?: AponiaApplicationOptions,
  ): Promise<AponiaApplication<ElysiaApplication<TRootModule>>>;
  static async create(
    rootModule: AponiaRootModule,
    options: AponiaApplicationOptions | ConfiguredAponiaApplicationOptions<AnyElysia> = {},
  ): Promise<AponiaApplication<AnyElysia>> {
    const { nativeApplication, logger, releaseRequest, staticDispatch } =
      await bootstrapAponiaApplication(rootModule, options);
    return new AponiaApplication(
      nativeApplication,
      logger,
      releaseRequest,
      {
        rootModule,
        options,
        reboot: (rebootOptions) => bootstrapAponiaApplication(rootModule, rebootOptions),
      },
      staticDispatch,
    );
  }

  /**
   * Prepares one DI container and one optional HTTP mount. The caller may resolve
   * providers before creating the application; either owner can close the fixture.
   *
   * @internal
   */
  static prepareApplication(
    rootModule: ModuleDefinition,
    logger?: LoggerService,
  ): {
    readonly container: AponiaContainer;
    readonly createApplication: (
      options: AponiaApplicationOptions,
      deferInit?: boolean,
    ) => Promise<AponiaApplication>;
    readonly close: () => Promise<void>;
  } {
    const prepared = prepareApplicationContainer(rootModule, logger);
    const { container } = prepared;
    const constructedControllers = new WeakMap<ModuleDefinition, Set<ControllerDefinition>>();
    let application: AponiaApplication | undefined;
    let native: ReturnType<typeof createElysiaRoot> | undefined;
    let lifecycleStarted = false;
    let deferred = false;
    let closing: Promise<void> | undefined;
    let closingFixture: Promise<void> | undefined;

    const close = (closeActiveConnections?: boolean, signal?: string) =>
      (closing ??= (async () => {
        const shutdown = readApplicationShutdown(native);
        if (shutdown !== undefined) {
          await shutdown(closeActiveConnections, signal);
          return;
        }
        const hooks = {
          includeController: (controller: ControllerDefinition, module: ModuleDefinition) =>
            constructedControllers.get(module)?.has(controller) === true,
          reverseModules: true,
        };
        const logger = prepared.logger;
        await runShutdownHooks(
          collectLifecycleCalls(container, "beforeApplicationShutdown", hooks),
          logger,
          signal,
        );
        await runShutdownHooks(collectLifecycleCalls(container, "onPluginDestroy", hooks), logger);
        await runShutdownHooks(collectLifecycleCalls(container, "onModuleDestroy", hooks), logger);
        await runShutdownHooks(
          collectLifecycleCalls(container, "onApplicationShutdown", hooks),
          logger,
          signal,
        );
      })());

    const createFacade = (options: AponiaApplicationOptions) => {
      native = createElysiaRoot(rootModule, options);
      prepared.bindNativeApplication(native);
      let mount: Promise<ApplicationBootstrapResult> | undefined;
      return new AponiaApplication(native, logger, undefined, {
        rootModule,
        options,
        deferredClose: close,
        reboot: (mountOptions) =>
          (mount ??= bootstrapAponiaApplication(rootModule, mountOptions, {
            prepared,
            nativeApplication: (native ??= createElysiaRoot(rootModule, mountOptions)),
            recordConstructedController(module, controller) {
              let controllers = constructedControllers.get(module);
              if (controllers === undefined) {
                controllers = new Set();
                constructedControllers.set(module, controllers);
              }
              controllers.add(controller);
            },
            beginLifecycle: () => {
              lifecycleStarted = true;
            },
          }).catch((error: unknown) => {
            // Before hooks run, retry against a clean native app. Once hooks start,
            // replaying them could re-open resources on the same singleton.
            if (!lifecycleStarted) {
              mount = undefined;
              native = undefined;
            }
            throw error;
          })),
      });
    };

    const createApplication = async (options: AponiaApplicationOptions, deferInit = false) => {
      if (closing !== undefined || closingFixture !== undefined) {
        throw diagnosticError("INVALID_CONFIGURATION", {
          code: "APO-E204",
          title: "Cannot mount a closed module container.",
          help: "Create a new container instead of reusing one that was closed.",
        });
      }
      const app = (application ??= createFacade(options));
      if (deferInit) {
        deferred = true;
        return app;
      }
      try {
        return await app.init();
      } catch (error) {
        // A caller that never received a facade can retry creation with new options.
        if (!lifecycleStarted && !deferred && application === app) {
          application = undefined;
        }
        throw error;
      }
    };

    return Object.freeze({
      container,
      createApplication,
      close: () => (closingFixture ??= application?.close() ?? close()),
    });
  }

  /**
   * Bootstraps and returns the composed Elysia instance itself.
   *
   * Statically declared native plugins and controller plugins retain their
   * exact route types for native Elysia tooling such as Eden Treaty.
   *
   * @param rootModule - The root class, descriptor, or descriptor artifact.
   * @param options - Logger, native plugins, enhancers, artifacts, and Elysia policy.
   * @returns The composed native Elysia application.
   *
   * @example
   * ```ts
   * const native = await AponiaFactory.createNative(AppModule);
   * ```
   */
  static createNative<
    const TRootModule extends AponiaRootModule,
    const TNativeApplication extends AnyElysia,
  >(
    rootModule: TRootModule,
    options: ConfiguredAponiaApplicationOptions<TNativeApplication>,
  ): Promise<ElysiaApplication<TRootModule, TNativeApplication>>;
  static createNative<const TRootModule extends AponiaRootModule>(
    rootModule: TRootModule,
    options?: AponiaApplicationOptions,
  ): Promise<ElysiaApplication<TRootModule>>;
  static async createNative(
    rootModule: AponiaRootModule,
    options: AponiaApplicationOptions | ConfiguredAponiaApplicationOptions<AnyElysia> = {},
  ): Promise<AnyElysia> {
    const { nativeApplication } = await bootstrapAponiaApplication(rootModule, options);
    return nativeApplication;
  }
}
