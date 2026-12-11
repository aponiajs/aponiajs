import { describe, expect, test } from "bun:test";
import { rewriteRegisterCalls } from "./register-calls.ts";

describe("rewriteRegisterCalls", () => {
  test("rewrites register and registerAsync on module receivers", () => {
    const result = rewriteRegisterCalls(
      `const a = CacheModule.register({});\nconst b = CacheModule.registerAsync({ useFactory: () => ({}) });\n`,
    );

    expect(result.changed).toBe(true);
    expect(result.source).toBe(
      `const a = CacheModule.forRoot({});\nconst b = CacheModule.forRootAsync({ useFactory: () => ({}) });\n`,
    );
    expect(result.rewritten).toEqual(["CacheModule.register", "CacheModule.registerAsync"]);
  });

  test("leaves PluginModule.register unchanged", () => {
    const source = `const plugin = PluginModule.register(myPlugin);\n`;
    const result = rewriteRegisterCalls(source);

    expect(result.changed).toBe(false);
    expect(result.source).toBe(source);
    expect(result.skipped).toEqual(["PluginModule.register"]);
  });

  test("leaves register on a non-module receiver unchanged", () => {
    const source = `const server = app.register(fastify);\n`;
    const result = rewriteRegisterCalls(source);

    expect(result.changed).toBe(false);
    expect(result.source).toBe(source);
  });

  test("rewrites a module and skips the plugin in the same file", () => {
    const result = rewriteRegisterCalls(
      `imports: [CacheModule.register({}), PluginModule.register(plugin)],\n`,
    );

    expect(result.changed).toBe(true);
    expect(result.source).toBe(
      `imports: [CacheModule.forRoot({}), PluginModule.register(plugin)],\n`,
    );
  });
});
