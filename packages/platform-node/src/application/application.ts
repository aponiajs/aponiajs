import type { AponiaHttpApplicationOptions, AponiaRootModule } from "@aponiajs/common";
import { AponiaHttpApplication, createBootstrapFactory } from "./bootstrap.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { incomingMessageToRequest } from "../host/request-conversion.ts";
import { writeResponse } from "../host/response-conversion.ts";
import { createNodeHost, type NodeApplication } from "../host/node-host.ts";

const factory = createBootstrapFactory<NodeApplication>(createNodeHost());

/** The managed application this platform returns. */
export type NodeAponiaApplication = AponiaHttpApplication<NodeApplication>;

/**
 * Boots an Aponia application onto Node.js.
 *
 * The returned wrapper answers through the native application it created, so
 * `listen()` binds a Node `http` server and `getHttpServer()` returns that
 * server once it is listening.
 */
export const AponiaFactory = {
  /** Boots the graph and returns the managed application. */
  async create(
    rootModule: AponiaRootModule,
    options: AponiaHttpApplicationOptions = {},
  ): Promise<NodeAponiaApplication> {
    return await factory.create(rootModule, options);
  },

  /** Boots the graph and returns the native Node application. */
  async createNative(
    rootModule: AponiaRootModule,
    options: AponiaHttpApplicationOptions = {},
  ): Promise<NodeApplication> {
    return await factory.createNative(rootModule, options);
  },
} as const;

/**
 * A Node `http` request listener that answers the requests the application
 * has a route for.
 *
 * Mount it on a server the caller owns:
 *
 * ```ts
 * const application = await AponiaFactory.create(AppModule);
 * const server = createServer(toNodeRequestListener(application));
 * server.listen(3000);
 * ```
 *
 * A request the application has no route for is declined by `tryHandle`, so
 * the listener answers it with `404` itself; mount the listener behind other
 * handlers when a request must continue elsewhere instead.
 *
 * @param application - The booted application.
 * @returns The request listener.
 */
export function toNodeRequestListener(
  application: NodeAponiaApplication,
): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const webRequest = incomingMessageToRequest(request);
    const answered = await application.tryHandle(webRequest, {
      ip: request.socket.remoteAddress,
      native: request,
    });
    await writeResponse(
      answered ?? new Response("404 Not Found", { status: 404 }),
      response,
      webRequest.method,
    );
  };
}
