import { AponiaFactory } from "@aponiajs/platform-deno";
import { AppModule } from "./app.module.ts";

// Run with Deno: `deno run --allow-net --allow-env src/main.ts`
// `Deno.serve` is the listener; there is no Bun or Node server here.
const port = Number(process.env.PORT ?? 3004);
const application = await AponiaFactory.create(AppModule, {
  prefix: "/api",
  singlePassPipeline: true,
});
await application.listen(port);

console.log(`[@aponiajs/example-deno] listening on ${application.getUrl()}/api`);
