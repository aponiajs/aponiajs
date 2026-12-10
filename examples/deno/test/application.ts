import { AponiaFactory, type DenoAponiaApplication } from "@aponiajs/platform-deno";
import { AppModule } from "../src/app.module.ts";

/** Each suite boots the real application on Deno and drives it in-process. */
export function createApplication(): Promise<DenoAponiaApplication> {
  return AponiaFactory.create(AppModule, {
    logger: false,
    prefix: "/api",
    singlePassPipeline: true,
  });
}

export function send(
  application: DenoAponiaApplication,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  return Promise.resolve(application.handle(new Request(`http://localhost/api${path}`, init)));
}
