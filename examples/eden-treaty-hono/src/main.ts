import { AponiaFactory } from "@aponiajs/platform-hono";
import { AppModule } from "./app.module.ts";

export async function bootstrap(): Promise<void> {
  const application = await AponiaFactory.create(AppModule, {
    singlePassPipeline: true,
  });
  const port = Number(Bun.env.PORT ?? 3121);
  await application.listen(port);
}

if (import.meta.main) {
  await bootstrap();
}
