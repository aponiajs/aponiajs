import type { IncomingMessage } from "node:http";
import {
  type GatewayHooks,
  type GatewayPlan,
  type GatewayServerOptions,
  type HostRequestInfo,
  type KernelAdapter,
  type MountedRoute,
  type PlatformCapability,
  type PlatformMountOptions,
  type PlatformRouteHandler,
  type RequestPipeline,
  type ResolvedMiddlewareConfig,
  type StaticAssetsOptions,
} from "@aponiajs/common";
import { NodeApplication } from "./node-application.ts";
import { createNodeListener, type NodeListener } from "./node-listener.ts";
import { loadWs } from "./node-websocket.ts";

/** The native application this platform creates. */
export type { NodeApplication };

const wsModule = await loadWs();

/**
 * The Node binding of an Aponia application.
 *
 * The platform owns its own router: each compiled route registers on the
 * native application, module middleware runs as a chain ahead of the routes,
 * and the listener is a Node `http` server that converts requests to Web
 * `Request` objects and streams the answers back out. WebSocket gateways
 * upgrade through the optional `ws` peer; a runtime where `ws` does not load
 * states no gateway support, and the boot refuses a graph that declares one.
 *
 * The same application boots unchanged on Bun and Node: the listener uses
 * only Node's standard library, and `ws` is the one peer, needed only for
 * gateways.
 *
 * @param wsOption - The loaded `ws` module, or `null` to state it absent.
 * @returns The host.
 */
export function createNodeHost(
  wsOption: typeof wsModule | null = wsModule,
): KernelAdapter<NodeApplication, IncomingMessage> {
  const ws = wsOption ?? undefined;

  return Object.freeze({
    kind: "host" as const,
    name: "node",
    capabilities: Object.freeze<PlatformCapability[]>([
      "http",
      "streaming",
      "multipart",
      ...(ws === undefined ? [] : ["websockets" as PlatformCapability]),
    ]),
    createApplication(name: string): NodeApplication {
      return new NodeApplication(name);
    },
    mountRoute(
      application: NodeApplication,
      mount: MountedRoute,
      handler: PlatformRouteHandler,
      options: PlatformMountOptions = {},
    ): void {
      application.mountRoute(mount, handler, options);
    },
    mountMiddleware(
      application: NodeApplication,
      configs: readonly ResolvedMiddlewareConfig[],
      options: PlatformMountOptions = {},
    ): void {
      if (configs.length === 0) {
        return;
      }
      application.mountMiddleware(configs, options);
    },
    mountStaticAssets(application: NodeApplication, options: StaticAssetsOptions): void {
      application.mountStaticAssets(options);
    },
    fetch(
      application: NodeApplication,
      request: Request,
      info?: HostRequestInfo<IncomingMessage>,
    ): Response | Promise<Response> {
      return application.fetch(request, info);
    },
    async listen(
      application: NodeApplication,
      port: number,
      pipeline?: RequestPipeline,
      staticRoutes?: Readonly<
        Record<string, Response | ((request: Request) => Response | Promise<Response>)>
      >,
    ): Promise<NodeListener> {
      return await createNodeListener(application, port, pipeline, staticRoutes, ws);
    },
    configureGatewayOptions(application: NodeApplication, options: GatewayServerOptions): void {
      application.configureGatewayOptions(options);
    },
    ...(ws === undefined
      ? /* istanbul ignore next -- ws is absent only where the peer is not installed */
        {}
      : {
          mountGateway(application: NodeApplication, plan: GatewayPlan, hooks: GatewayHooks): void {
            application.mountGateway(plan, hooks);
          },
        }),
  });
}
