import { AponiaFactory, type H3AponiaApplication } from "@aponiajs/platform-h3";
import { AppModule } from "../src/app.module.ts";

export function createApplication(): Promise<H3AponiaApplication> {
  return AponiaFactory.create(AppModule, { logger: false, singlePassPipeline: true });
}
