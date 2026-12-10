import { describe, expect, test } from "bun:test";
import { loadWs, type WsModule } from "./node-websocket.ts";

describe("ws loader", () => {
  test("states undefined when the loader fails", async () => {
    expect(
      await loadWs(() => {
        throw new Error("no ws here");
      }),
    ).toBeUndefined();
    expect(await loadWs(() => Promise.reject(new Error("no ws here")))).toBeUndefined();
  });

  test("returns the loaded module", async () => {
    const fake = { WebSocketServer: class {} } as unknown as WsModule;
    expect(await loadWs(() => Promise.resolve(fake))).toBe(fake);
  });

  test("loads the real peer by default", async () => {
    const loaded = await loadWs();
    expect(loaded).not.toBeUndefined();
    expect(typeof loaded!.WebSocketServer).toBe("function");
  });
});
