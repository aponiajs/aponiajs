import { Context, Controller, Get, State } from "@aponiajs/common";
import { type AppState } from "@aponiajs/platform-elysia";
import { clock } from "./clock.plugin.ts";

/**
 * Reading what a native plugin adds. Each handler names the plugin values it
 * reads through a property-scoped `@Context()`, so the build can generate an
 * invoker for it; the whole context stays unnamed, because no generated
 * module can name its type. The plugin type is named explicitly on the
 * store, because compiling a controller erases its module imports.
 */
@Controller("plugins")
export class PluginContextController {
  @Get()
  read(
    @Context("now") now: () => string,
    @Context("traceId") traceId: string,
    @Context("scope") scope: string,
    @State() store: AppState<clock>,
  ): {
    now: string;
    traceId: string;
    scope: string;
    requests: number;
  } {
    store.requests += 1;
    return {
      now: now(),
      traceId,
      scope,
      requests: store.requests,
    };
  }

  @Get("plugin-local")
  readPluginLocal(@Context("pluginOnly") pluginOnly: string | undefined): {
    pluginOnly: string | null;
  } {
    // A derive scoped to the plugin never reaches a controller mounted beside
    // it, so the read stays `undefined` and the route answers `null`.
    return { pluginOnly: pluginOnly ?? null };
  }

  @Get("budget")
  readBudget(@Context("budget") budget: number | undefined): { budget: unknown } {
    return { budget: budget ?? null };
  }
}
