import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

export async function bootstrap(): Promise<void> {
  // `health: true` mounts the liveness and readiness probes at
  // `/health/live` and `/health/ready`, beside the observability modules
  // `AppModule` imports.
  const application = await AponiaFactory.create(AppModule, { health: true });
  const port = Number(Bun.env.PORT ?? 3000);
  await application.listen(port);
}

if (import.meta.main) {
  await bootstrap();
}
