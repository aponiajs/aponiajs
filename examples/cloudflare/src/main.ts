import { AponiaFactory } from "@aponiajs/platform-hono";
import { defineCloudflareWorker } from "@aponiajs/cloudflare";
import { AppModule } from "./app.module.ts";

// The same application serves two deliveries: the Workers entrypoint below,
// and a local Hono listener for development (`bun run src/main.ts`).
const application = await AponiaFactory.create(AppModule, {
  logger: false,
  prefix: "/api",
  singlePassPipeline: true,
});

export default defineCloudflareWorker(application);

export async function bootstrap(): Promise<void> {
  const port = Number(Bun.env.PORT ?? 3161);
  await application.listen(port);
}

if (import.meta.main) {
  await bootstrap();
}
