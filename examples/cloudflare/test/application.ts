import { AponiaFactory, type HonoAponiaApplication } from "@aponiajs/platform-hono";
import { AppModule } from "../src/app.module.ts";

/** Each suite boots the real application on Hono and drives it in-process. */
export function createApplication(): Promise<HonoAponiaApplication> {
  return AponiaFactory.create(AppModule, {
    logger: false,
    prefix: "/api",
    singlePassPipeline: true,
  });
}

export function send(
  application: HonoAponiaApplication,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  return Promise.resolve(application.handle(new Request(`http://localhost/api${path}`, init)));
}
