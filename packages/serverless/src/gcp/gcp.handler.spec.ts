import { describe, expect, test } from "bun:test";
import { Body, Controller, Get, Module, Post, Query } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import {
  createGcpFunctionHandler,
  type GcpHttpResponse,
  type ServerlessApplication,
} from "../index.ts";

interface RecordedResponse {
  status?: number;
  headers: Record<string, string | readonly string[]>;
  body: unknown;
}

function recordingResponse(): { response: GcpHttpResponse; recorded: RecordedResponse } {
  const recorded: RecordedResponse = { headers: {}, body: undefined };
  const response: GcpHttpResponse = {
    status(code) {
      recorded.status = code;
    },
    set(field, value) {
      recorded.headers[field.toLowerCase()] = value;
    },
    send(body) {
      recorded.body = body;
    },
  };
  return { response, recorded };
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

describe("createGcpFunctionHandler", () => {
  test("reads a Cloud Functions request with a raw body into a request", async () => {
    const handler = createGcpFunctionHandler(echoApplication());
    const { response, recorded } = recordingResponse();
    await handler(
      {
        method: "POST",
        originalUrl: "/users?page=2",
        headers: { host: "api.test", "content-type": "application/json" },
        rawBody: Buffer.from(JSON.stringify({ name: "ada" })),
      },
      response,
    );

    expect(recorded.status).toBe(200);
    expect(recorded.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(recorded.body as string)).toMatchObject({
      url: "https://api.test/users?page=2",
      method: "POST",
      body: JSON.stringify({ name: "ada" }),
    });
  });

  test("re-encodes a framework-parsed JSON body", async () => {
    const handler = createGcpFunctionHandler(echoApplication());
    const { response, recorded } = recordingResponse();
    await handler(
      {
        method: "POST",
        url: "/users",
        headers: { host: "api.test" },
        body: { name: "grace" },
      },
      response,
    );

    expect(JSON.parse(recorded.body as string)).toMatchObject({
      method: "POST",
      body: JSON.stringify({ name: "grace" }),
    });
  });

  test("reads Headers-instance headers, record gaps, and a string body", async () => {
    const handler = createGcpFunctionHandler(echoApplication());

    // Headers instance without a host: the host falls back to localhost.
    const headed = recordingResponse();
    await handler(
      {
        method: "POST",
        originalUrl: "/users",
        headers: new Headers({ "content-type": "application/json" }),
        rawBody: Buffer.from(JSON.stringify({ name: "ada" })),
      },
      headed.response,
    );
    expect(JSON.parse(headed.recorded.body as string)).toMatchObject({
      url: "https://localhost/users",
      method: "POST",
      body: JSON.stringify({ name: "ada" }),
    });

    // Record headers with an undefined value and no host, plus a string body.
    const stringBody = recordingResponse();
    await handler(
      {
        method: "POST",
        url: "/users",
        headers: { "x-unset": undefined, "content-type": "application/json" },
        body: "raw string",
      },
      stringBody.response,
    );
    expect(JSON.parse(stringBody.recorded.body as string)).toMatchObject({
      url: "https://localhost/users",
      body: "raw string",
    });

    // A POST with neither rawBody nor body carries no body.
    const empty = recordingResponse();
    await handler({ method: "POST", url: "/users", headers: { host: "api.test" } }, empty.response);
    expect(JSON.parse(empty.recorded.body as string)).toMatchObject({ body: "" });
  });

  test("returns a binary response as a Buffer", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
    const handler = createGcpFunctionHandler({
      handle: () => new Response(bytes, { headers: { "content-type": "image/png" } }),
    });
    const { response, recorded } = recordingResponse();
    await handler({ method: "GET", url: "/logo.png", headers: { host: "api.test" } }, response);

    expect(recorded.status).toBe(200);
    expect(recorded.headers["content-type"]).toBe("image/png");
    expect(Buffer.isBuffer(recorded.body)).toBe(true);
    expect(recorded.body).toEqual(Buffer.from(bytes));
  });

  test("separates set-cookie into one array", async () => {
    const headers = new Headers();
    headers.append("set-cookie", "a=1; Path=/");
    headers.append("set-cookie", "b=2; Path=/");
    headers.set("x-custom", "yes");
    const handler = createGcpFunctionHandler({
      handle: () => new Response("ok", { headers }),
    });
    const { response, recorded } = recordingResponse();
    await handler({ method: "GET", url: "/", headers: { host: "api.test" } }, response);

    expect(recorded.headers["set-cookie"]).toEqual(["a=1; Path=/", "b=2; Path=/"]);
    expect(recorded.headers["x-custom"]).toBe("yes");
  });

  test("declares text/plain when the application answered text without a type", async () => {
    const handler = createGcpFunctionHandler({
      handle: () => new Response("ok"),
    });
    const { response, recorded } = recordingResponse();
    await handler({ method: "GET", url: "/", headers: { host: "api.test" } }, response);

    expect(recorded.headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(recorded.body).toBe("ok");
  });

  test("sends an empty body", async () => {
    const handler = createGcpFunctionHandler({
      handle: () => new Response(null, { status: 204 }),
    });
    const { response, recorded } = recordingResponse();
    await handler({ method: "GET", url: "/empty", headers: { host: "api.test" } }, response);

    expect(recorded.status).toBe(204);
    expect(recorded.body).toBe("");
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
      const handler = createGcpFunctionHandler(application);

      const read = recordingResponse();
      await handler(
        {
          method: "GET",
          originalUrl: "/hello?name=ada",
          headers: { host: "api.test" },
        },
        read.response,
      );
      expect(read.recorded).toMatchObject({ status: 200, body: "hello ada" });

      const create = recordingResponse();
      await handler(
        {
          method: "POST",
          originalUrl: "/hello",
          headers: { host: "api.test", "content-type": "application/json" },
          rawBody: Buffer.from(JSON.stringify({ name: "grace" })),
        },
        create.response,
      );
      expect(create.recorded).toMatchObject({ status: 200, body: "created grace" });
    } finally {
      await application.close();
    }
  });
});
