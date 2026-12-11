import { AponiaFactory } from "@aponiajs/platform-h3";
import { toNitroHandler } from "@aponiajs/nitro";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, {
  logger: false,
  singlePassPipeline: true,
});

export const nitroHandler = toNitroHandler(application);

export async function bootstrap(): Promise<void> {
  const port = Number(Bun.env.PORT ?? 3160);
  await application.listen(port);
}

if (import.meta.main) {
  await bootstrap();
}
