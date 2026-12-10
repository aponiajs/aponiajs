import { AponiaFactory, type H3AponiaApplication } from "@aponiajs/platform-h3";
import { toNitroHandler } from "@aponiajs/nitro";
import type { EventHandlerWithFetch } from "nitro";
import { AppModule } from "../src/app.module.ts";

export interface NitroTestApplication {
  readonly application: H3AponiaApplication;
  readonly handler: EventHandlerWithFetch;
}

/** Each suite boots the real application on H3 and drives it through the Nitro handler. */
export async function createApplication(): Promise<NitroTestApplication> {
  const application = await AponiaFactory.create(AppModule, {
    logger: false,
    singlePassPipeline: true,
  });
  return { application, handler: toNitroHandler(application) };
}

export function send(
  handler: EventHandlerWithFetch,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  return handler.fetch(new Request(`http://localhost${path}`, init));
}
