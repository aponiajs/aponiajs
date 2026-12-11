import { AponiaFactory, type HonoAponiaApplication } from "@aponiajs/platform-hono";
import { AppModule } from "../src/app.module.ts";

export function createApplication(): Promise<HonoAponiaApplication> {
  return AponiaFactory.create(AppModule, { logger: false, singlePassPipeline: true });
}
