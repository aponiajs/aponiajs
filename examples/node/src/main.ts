import { AponiaFactory } from "@aponiajs/platform-node";
import { AppModule } from "./app.module.ts";

const port = Number(process.env.PORT ?? 3003);
const application = await AponiaFactory.create(AppModule, {
  prefix: "/api",
  singlePassPipeline: true,
});
await application.listen(port);

console.log(`[@aponiajs/example-node] listening on ${application.getUrl()}/api`);
