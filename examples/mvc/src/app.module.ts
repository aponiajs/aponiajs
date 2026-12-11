import { Module } from "@aponiajs/common";
import { ViewModule } from "@aponiajs/view";
import { ArticlesModule } from "./articles/articles.module.ts";
import { createViewOptions } from "./view-options.ts";

@Module({
  imports: [ViewModule.registerAsync({ useFactory: createViewOptions }), ArticlesModule],
})
export class AppModule {}
