import { AponiaFactory, type NodeAponiaApplication } from "@aponiajs/platform-node";
import { AppModule } from "../src/app.module.ts";

/** Each suite boots the real application on Node and drives it natively. */
export function createApplication(): Promise<NodeAponiaApplication> {
  return AponiaFactory.create(AppModule, {
    logger: false,
    prefix: "/api",
    singlePassPipeline: true,
  });
}

export function send(
  application: NodeAponiaApplication,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  return Promise.resolve(application.handle(new Request(`http://localhost/api${path}`, init)));
}
