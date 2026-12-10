import { describe, expect, test } from "bun:test";
import { Body, Controller, Get, Module, Post, Query } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import {
  createAzureFunctionsHandler,
  type AzureHttpRequest,
  type ServerlessApplication,
} from "../index.ts";

function azureRequest(
  url: string,
  init: { readonly method?: string; readonly headers?: Headers; readonly body?: string } = {},
): AzureHttpRequest {
  const bytes = init.body === undefined ? undefined : new TextEncoder().encode(init.body);
  return {
    url,
    method: init.method ?? "GET",
    headers: init.headers ?? new Headers(),
    arrayBuffer: async () =>
      bytes === undefined
        ? new ArrayBuffer(0)
        : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

function echoApplication(): ServerlessApplication {
  return {
    handle: async (request) =>
      new Response(
        JSON.stringify({
          url: request.url,
          method: request.method,
          body: await request.text(),
        }),
        { headers: { "content-type": "application/json" } },
      ),
  };
}

describe("createAzureFunctionsHandler", () => {
  test("reads an Azure Functions request into a request", async () => {
    const handler = createAzureFunctionsHandler(echoApplication());
    const result = await handler(
      azureRequest("https://api.test/users?page=2", {
        method: "POST",
        headers: new Headers({
          "content-type": "application/json",
          host: "api.test",
        }),
        body: JSON.stringify({ name: "ada" }),
      }),
    );

    expect(result.status).toBe(200);
    expect(JSON.parse(result.body as string)).toMatchObject({
      url: "https://api.test/users?page=2",
      method: "POST",
      body: JSON.stringify({ name: "ada" }),
    });
  });

  test("returns a binary response as Uint8Array", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    const handler = createAzureFunctionsHandler({
      handle: () => new Response(bytes, { headers: { "content-type": "image/png" } }),
    });
    const result = await handler(azureRequest("https://api.test/logo.png"));

    expect(result.status).toBe(200);
    expect(result.body).toBeInstanceOf(Uint8Array);
    expect(result.body).toEqual(bytes);
  });

  test("separates set-cookie into the cookies array", async () => {
    const headers = new Headers();
    headers.append("set-cookie", "a=1; Path=/");
    headers.append("set-cookie", "b=2; Path=/");
    headers.set("x-custom", "yes");
    const handler = createAzureFunctionsHandler({
      handle: () => new Response("ok", { headers }),
    });
    const result = await handler(azureRequest("https://api.test/"));

    expect(result.cookies).toEqual(["a=1; Path=/", "b=2; Path=/"]);
    expect(result.headers).toMatchObject({ "x-custom": "yes" });
    expect(result.headers?.["set-cookie"]).toBeUndefined();
  });

  test("ignores a body on GET", async () => {
    const handler = createAzureFunctionsHandler(echoApplication());
    const result = await handler(
      azureRequest("https://api.test/users", {
        method: "GET",
        body: "must be ignored",
      }),
    );

    expect(JSON.parse(result.body as string)).toMatchObject({ method: "GET", body: "" });
  });

  test("returns an empty body as empty text", async () => {
    const handler = createAzureFunctionsHandler({
      handle: () => new Response(null, { status: 204 }),
    });
    const result = await handler(azureRequest("https://api.test/empty"));

    expect(result.status).toBe(204);
    expect(result.body).toBe("");
    expect(result.cookies).toBeUndefined();
  });

  test("answers through a real Aponia application", async () => {
    @Controller("hello")
    class HelloController {
      @Get()
      read(@Query("name") name: string): string {
        return `hello ${name}`;
      }

      @Post()
      create(@Body() body: { readonly name: string }): string {
        return `created ${body.name}`;
      }
    }

    @Module({ controllers: [HelloController] })
    class HelloModule {}

    const application = await AponiaFactory.create(HelloModule, { logger: false });
    try {
      const handler = createAzureFunctionsHandler(application);
      const read = await handler(
        azureRequest("https://api.test/hello?name=ada", {
          method: "GET",
          headers: new Headers({ host: "api.test" }),
        }),
      );
      expect(read).toMatchObject({ status: 200, body: "hello ada" });

      const create = await handler(
        azureRequest("https://api.test/hello", {
          method: "POST",
          headers: new Headers({
            host: "api.test",
            "content-type": "application/json",
          }),
          body: JSON.stringify({ name: "grace" }),
        }),
      );
      expect(create).toMatchObject({ status: 200, body: "created grace" });
    } finally {
      await application.close();
    }
  });
});
