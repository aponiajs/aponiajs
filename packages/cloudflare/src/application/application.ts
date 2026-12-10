import type { AponiaHttpApplicationOptions, AponiaRootModule } from "@aponiajs/common";
import { AponiaHttpApplication, createBootstrapFactory } from "./bootstrap.ts";
import { createCloudflareHost, type CloudflareApplication } from "../worker/cloudflare-host.ts";

const factory = createBootstrapFactory<CloudflareApplication>(createCloudflareHost());

/** The managed application this platform returns. */
export type CloudflareAponiaApplication = AponiaHttpApplication<CloudflareApplication>;

/**
 * Boots an Aponia application onto Cloudflare Workers.
 *
 * The returned wrapper answers through the native application it created;
 * Workers own the server, so there is no `listen()`: export the application
 * through `defineCloudflareWorker` instead, and serve gateways through the
 * Durable Object class `createAponiaDurableObject` builds from the native
 * application's recorded gateways.
 */
export const AponiaFactory = {
  /** Boots the graph and returns the managed application. */
  async create(
    rootModule: AponiaRootModule,
    options: AponiaHttpApplicationOptions = {},
  ): Promise<CloudflareAponiaApplication> {
    return await factory.create(rootModule, options);
  },

  /** Boots the graph and returns the native Cloudflare application. */
  async createNative(
    rootModule: AponiaRootModule,
    options: AponiaHttpApplicationOptions = {},
  ): Promise<CloudflareApplication> {
    return await factory.createNative(rootModule, options);
  },
} as const;
