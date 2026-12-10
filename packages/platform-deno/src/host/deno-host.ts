import { AponiaError } from "@aponiajs/common";
import type {
  GatewayHooks,
  GatewayPlan,
  GatewayServerOptions,
  HostRequestInfo,
  KernelAdapter,
  MountedRoute,
  PlatformCapability,
  PlatformMountOptions,
  PlatformRouteHandler,
  RequestPipeline,
  ResolvedMiddlewareConfig,
} from "@aponiajs/common";
import { DenoApplication } from "./deno-application.ts";
import { createDenoListener, type DenoListener } from "./deno-listener.ts";
import type { DenoServeFunction, DenoUpgradeWebSocketFunction } from "./deno-runtime.ts";
import { readDenoRuntime } from "./deno-runtime.ts";

/** The native application this platform creates. */
export type { DenoApplication };

/** What a caller may inject to run this host without a Deno runtime. */
export interface DenoHostOptions {
  /** The `Deno.serve` function; read from the `Deno` global when omitted. */
  readonly serve?: DenoServeFunction | undefined;
  /** The `Deno.upgradeWebSocket` function; read from the `Deno` global when omitted. */
  readonly upgradeWebSocket?: DenoUpgradeWebSocketFunction | undefined;
}

/**
 * The Deno binding of an Aponia application.
 *
 * The platform owns its own router: each compiled route registers on the
 * native application, module middleware runs as a chain ahead of the routes,
 * and the listener is `Deno.serve` answering through the application's
 * `fetch`. WebSocket gateways upgrade through `Deno.upgradeWebSocket`; a
 * runtime where Deno is absent states no gateway support, and the boot
 * refuses a graph that declares one.
 *
 * The same application boots unchanged on Bun, Node, and Deno for
 * in-process handling: `handle()` needs no Deno global. `listen()` needs
 * one, and refuses with `UNSUPPORTED_PLATFORM_FEATURE` when it is absent, so
 * a test or a non-Deno runtime fails with a named cause instead of a
 * `ReferenceError` on `Deno`.
 *
 * @param options - The Deno functions to serve and upgrade with, or the
 * `Deno` global's own when omitted.
 * @returns The host.
 */
export function createDenoHost(options: DenoHostOptions = {}): KernelAdapter<DenoApplication> {
  const runtime = readDenoRuntime();
  const serve = options.serve ?? runtime?.serve;
  const upgradeWebSocket = options.upgradeWebSocket ?? runtime?.upgradeWebSocket;

  return Object.freeze({
    kind: "host" as const,
    name: "deno",
    capabilities: Object.freeze<PlatformCapability[]>([
      "http",
      "streaming",
      "multipart",
      ...(upgradeWebSocket === undefined ? [] : ["websockets" as PlatformCapability]),
    ]),
    createApplication(name: string): DenoApplication {
      return new DenoApplication(name);
    },
    mountRoute(
      application: DenoApplication,
      mount: MountedRoute,
      handler: PlatformRouteHandler,
      options: PlatformMountOptions = {},
    ): void {
      application.mountRoute(mount, handler, options);
    },
    mountMiddleware(
      application: DenoApplication,
      configs: readonly ResolvedMiddlewareConfig[],
      options: PlatformMountOptions = {},
    ): void {
      if (configs.length === 0) {
        return;
      }
      application.mountMiddleware(configs, options);
    },
    fetch(
      application: DenoApplication,
      request: Request,
      info?: HostRequestInfo,
    ): Response | Promise<Response> {
      return application.fetch(request, info);
    },
    async listen(
      application: DenoApplication,
      port: number,
      pipeline?: RequestPipeline,
      staticRoutes?: Readonly<
        Record<string, Response | ((request: Request) => Response | Promise<Response>)>
      >,
    ): Promise<DenoListener> {
      if (serve === undefined) {
        throw new AponiaError(
          "UNSUPPORTED_PLATFORM_FEATURE",
          "The deno platform needs the Deno runtime to listen; run the application with `deno run` instead.",
          { feature: "listen", platform: "deno" },
        );
      }
      return createDenoListener(application, port, pipeline, staticRoutes, serve, upgradeWebSocket);
    },
    configureGatewayOptions(application: DenoApplication, options: GatewayServerOptions): void {
      application.configureGatewayOptions(options);
    },
    ...(upgradeWebSocket === undefined
      ? /* istanbul ignore next -- Deno is absent only where the runtime is not Deno */
        {}
      : {
          mountGateway(application: DenoApplication, plan: GatewayPlan, hooks: GatewayHooks): void {
            application.mountGateway(plan, hooks);
          },
        }),
  });
}
