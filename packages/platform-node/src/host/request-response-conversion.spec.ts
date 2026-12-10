import { describe, expect, test } from "bun:test";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { incomingMessageToRequest, upgradeMessageToRequest } from "./request-conversion.ts";
import { writeResponse } from "./response-conversion.ts";

/** A fake incoming message carrying repeated and absent header values. */
function fakeMessage(): IncomingMessage {
  return {
    headers: {
      host: "example.test",
      "x-skip": undefined,
      "x-multi": ["a", "b"],
      "x-one": "1",
    },
    url: "/x?y=1",
    method: "GET",
  } as unknown as IncomingMessage;
}

/** Runs one handler on a real listener and returns the fetched response. */
async function roundTrip(
  handler: (request: IncomingMessage, response: ServerResponse) => Promise<void> | void,
  init: RequestInit & { path?: string } = {},
): Promise<Response> {
  const server = createServer((request, response) => {
    void Promise.resolve(handler(request, response)).catch(() => {
      if (!response.headersSent) {
        response.writeHead(500);
      }
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  try {
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    return await fetch(`http://127.0.0.1:${port}${init.path ?? "/"}`, init);
  } finally {
    // The fetch agent keeps the connection alive, so `close()` alone would
    // wait for it; drop idle connections first so the server stops promptly.
    server.closeIdleConnections();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("request conversion", () => {
  test("builds a GET request without a body and forwards the headers", async () => {
    let method = "";
    let header: string | null = null;
    await roundTrip(
      async (message, outgoing) => {
        const request = incomingMessageToRequest(message);
        method = request.method;
        header = request.headers.get("x-test");
        outgoing.end();
      },
      { headers: { "x-test": "yes" } },
    );
    expect(method).toBe("GET");
    expect<string | null>(header).toBe("yes");
  });

  test("streams a POST body through without buffering it whole", async () => {
    let body = "";
    await roundTrip(
      async (message, outgoing) => {
        const request = incomingMessageToRequest(message);
        body = await request.text();
        outgoing.end();
      },
      { method: "POST", body: "hello-post", headers: { "content-type": "text/plain" } },
    );
    expect(body).toBe("hello-post");
  });

  test("builds an upgrade request carrying the headers and no body", async () => {
    let header: string | null = null;
    let method = "";
    await roundTrip(
      async (message, outgoing) => {
        const request = upgradeMessageToRequest(message);
        header = request.headers.get("x-allow");
        method = request.method;
        outgoing.end();
      },
      { headers: { "x-allow": "yes" } },
    );
    expect<string | null>(header).toBe("yes");
    expect(method).toBe("GET");
  });

  test("appends repeated headers and skips absent ones", () => {
    const message = fakeMessage();
    const request = incomingMessageToRequest(message);
    expect(request.url).toBe("http://example.test/x?y=1");
    expect(request.headers.get("x-multi")).toBe("a, b");
    expect(request.headers.get("x-one")).toBe("1");
    expect(request.headers.has("x-skip")).toBe(false);
  });

  test("appends repeated headers on the upgrade request too", () => {
    const request = upgradeMessageToRequest(fakeMessage());
    expect(request.url).toBe("http://example.test/x?y=1");
    expect(request.method).toBe("GET");
    expect(request.headers.get("x-multi")).toBe("a, b");
    expect(request.headers.has("x-skip")).toBe(false);
  });
});

describe("response conversion", () => {
  test("streams a body out and sends set-cookie as separate headers", async () => {
    const response = await roundTrip(async (_message, outgoing) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("one-"));
          controller.enqueue(new TextEncoder().encode("two"));
          controller.close();
        },
      });
      const answer = new Response(body, {
        headers: { "content-type": "text/plain", "x-test": "yes" },
      });
      answer.headers.append("set-cookie", "a=1; Path=/");
      answer.headers.append("set-cookie", "b=2; Path=/");
      await writeResponse(answer, outgoing, "GET");
    });
    expect(await response.text()).toBe("one-two");
    expect(response.headers.get("x-test")).toBe("yes");
    expect(response.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/"]);
  });

  test("sends no body for HEAD and 204", async () => {
    const head = await roundTrip(async (_message, outgoing) => {
      await writeResponse(new Response("body", { status: 200 }), outgoing, "HEAD");
    });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");

    const empty = await roundTrip(async (_message, outgoing) => {
      await writeResponse(new Response(null, { status: 204 }), outgoing, "GET");
    });
    expect(empty.status).toBe(204);
    expect(await empty.text()).toBe("");
  });

  test("writes a stated status text", async () => {
    const response = await roundTrip(async (_message, outgoing) => {
      await writeResponse(
        new Response("ok", { status: 200, statusText: "All Good" }),
        outgoing,
        "GET",
      );
    });
    expect(response.status).toBe(200);
    expect(response.statusText).toBe("All Good");
    expect(await response.text()).toBe("ok");
  });

  test("destroys the response when the body stream fails mid-write", async () => {
    // The pipeline fails after the headers are out, so the client sees the
    // connection close instead of a complete response.
    let rejected: unknown;
    try {
      await roundTrip(async (_message, outgoing) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.error(new Error("stream boom"));
          },
        });
        await writeResponse(new Response(body), outgoing, "GET");
      });
    } catch (error) {
      rejected = error;
    }
    expect(rejected).toBeInstanceOf(Error);
  });
});
