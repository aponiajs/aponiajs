import type { AponiaHttpApplicationOptions, AponiaRootModule } from "@aponiajs/common";
import { AponiaHttpApplication, createBootstrapFactory } from "./bootstrap.ts";
import type { DenoServeHandlerInfo } from "../host/deno-runtime.ts";
import { createDenoHost, type DenoApplication } from "../host/deno-host.ts";

const factory = createBootstrapFactory<DenoApplication>(createDenoHost());

/** The managed application this platform returns. */
export type DenoAponiaApplication = AponiaHttpApplication<DenoApplication>;

/**
 * Boots an Aponia application onto Deno.
 *
 * The returned wrapper answers through the native application it created, so
 * `listen()` binds `Deno.serve` and `getHttpServer()` returns that server
 * once it is listening. In-process `handle()` works on any runtime; `listen()`
 * needs the Deno runtime and refuses with `UNSUPPORTED_PLATFORM_FEATURE`
 * when it is absent.
 */
export const AponiaFactory = {
  /** Boots the graph and returns the managed application. */
  async create(
    rootModule: AponiaRootModule,
    options: AponiaHttpApplicationOptions = {},
  ): Promise<DenoAponiaApplication> {
    return await factory.create(rootModule, options);
  },

  /** Boots the graph and returns the native Deno application. */
  async createNative(
    rootModule: AponiaRootModule,
    options: AponiaHttpApplicationOptions = {},
  ): Promise<DenoApplication> {
    return await factory.createNative(rootModule, options);
  },
} as const;

/**
 * A `Deno.serve` handler that answers the requests the application has a
 * route for.
 *
 * Use it when the caller owns the `Deno.serve` call instead of `listen()`:
 *
 * ```ts
 * const application = await AponiaFactory.create(AppModule);
 * Deno.serve({ port: 8000, handler: toDenoServeHandler(application) });
 * ```
 *
 * The handler threads the peer address from the serve info, so `@Ip()` reads
 * it; a request the application has no route for is declined by `tryHandle`,
 * so the handler answers it with `404` itself.
 *
 * @param application - The booted application.
 * @returns The serve handler.
 */
export function toDenoServeHandler(
  application: DenoAponiaApplication,
): (request: Request, info: DenoServeHandlerInfo) => Promise<Response> {
  return async (request, info) => {
    const answered = await application.tryHandle(request, {
      ip: info.remoteAddr.hostname,
    });
    return answered ?? new Response("404 Not Found", { status: 404 });
  };
}
