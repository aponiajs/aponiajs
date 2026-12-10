import { Module } from "@aponiajs/common";
import { MetricsModule } from "@aponiajs/metrics";
import { OpenApiModule } from "@aponiajs/openapi";
import { OpenTelemetryModule } from "@aponiajs/opentelemetry";
import { TerminusModule } from "@aponiajs/terminus";
import { GreetingModule } from "./greeting/greeting.module.ts";
import { OpenApiConfig } from "./openapi.config.ts";

/**
 * The minimal application, with the observability defaults on: the
 * OpenAPI document at `/openapi/json`, Prometheus metrics at `/metrics`,
 * a tracing span per request, and the health probes `main.ts` enables.
 * The document is served because this is not production; in production
 * it stays off unless `OpenApiModule` is explicitly enabled.
 */
@Module({
  imports: [
    GreetingModule,
    OpenApiModule.forRoot({ configuration: OpenApiConfig }),
    MetricsModule.forRoot(),
    OpenTelemetryModule.forRoot(),
    TerminusModule.forRoot(),
  ],
})
export class AppModule {}
