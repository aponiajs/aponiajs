import { describe, expect, test } from "bun:test";
import { Controller, Get, Module } from "@aponiajs/common";
import { AponiaFactory } from "./index.ts";

const encoder = new TextEncoder();

@Controller("stream")
class StreamController {
  @Get("plain")
  plain(): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode("chunk-one"));
        controller.enqueue(encoder.encode("chunk-two"));
        controller.close();
      },
    });
  }

  @Get("async")
  async asyncPlain(): Promise<ReadableStream<Uint8Array>> {
    return this.plain();
  }
}

@Module({ controllers: [StreamController] })
class StreamModule {}

describe("a bare ReadableStream return on Elysia", () => {
  test("streams the body instead of JSON-encoding it to {}", async () => {
    const application = await AponiaFactory.create(StreamModule, { logger: false });

    const response = await application.handle(new Request("http://localhost/stream/plain"));
    expect(await response.text()).toBe("chunk-onechunk-two");

    const asyncResponse = await application.handle(new Request("http://localhost/stream/async"));
    expect(await asyncResponse.text()).toBe("chunk-onechunk-two");
    await application.close();
  });
});
