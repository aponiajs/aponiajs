import type {
  GatewayHooks,
  GatewayPlan,
  HostRequestInfo,
  KernelAdapter,
  MountedRoute,
  PlatformCapability,
  PlatformMountOptions,
  PlatformRouteHandler,
  ResolvedMiddlewareConfig,
} from "@aponiajs/common";
import { CloudflareApplication } from "./cloudflare-application.ts";

/** The native application this platform creates. */
export type { CloudflareApplication };

/**
 * The Cloudflare Workers binding of an Aponia application.
 *
 * The platform owns its own router: each compiled route registers on the
 * native application and module middleware runs as a chain ahead of the
 * routes. There is no listener — Workers own the server — so `listen()` is
 * absent and the managed application refuses it with
 * `UNSUPPORTED_PLATFORM_FEATURE`, and no static files are served from this
 * host. WebSocket gateways are recorded on the native application for the
 * Durable Object class `createAponiaDurableObject` builds; the fetch host
 * itself opens no socket.
 *
 * Capabilities state what the fetch host genuinely has: `http`, `streaming`,
 * and `multipart`. `websockets` is deliberately absent — the upgrade lives
 * in the Durable Object, not on this host — and `backgroundWork` is absent
 * too: cron and queue registrations stay valid, but the deployment must
 * supply Workers Cron Triggers and Queues for them.
 *
 * @returns The host.
 */
export function createCloudflareHost(): KernelAdapter<CloudflareApplication> {
  return Object.freeze({
    kind: "host" as const,
    name: "cloudflare",
    capabilities: Object.freeze<PlatformCapability[]>(["http", "streaming", "multipart"]),
    createApplication(name: string): CloudflareApplication {
      return new CloudflareApplication(name);
    },
    mountRoute(
      application: CloudflareApplication,
      mount: MountedRoute,
      handler: PlatformRouteHandler,
      options: PlatformMountOptions = {},
    ): void {
      application.mountRoute(mount, handler, options);
    },
    mountMiddleware(
      application: CloudflareApplication,
      configs: readonly ResolvedMiddlewareConfig[],
      options: PlatformMountOptions = {},
    ): void {
      if (configs.length === 0) {
        return;
      }
      application.mountMiddleware(configs, options);
    },
    fetch(
      application: CloudflareApplication,
      request: Request,
      info?: HostRequestInfo,
    ): Response | Promise<Response> {
      return application.fetch(request, info);
    },
    mountGateway(application: CloudflareApplication, plan: GatewayPlan, hooks: GatewayHooks): void {
      application.mountGateway(plan, hooks);
    },
  });
}
