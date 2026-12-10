import { createServer } from "node:http";
import { connect } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Injectable,
  Ip,
  Module,
  Param,
  Post,
  ResponseSettings,
  type AponiaMiddleware,
  type MiddlewareConsumer,
  type ResponseSettingsState,
  type RouteContext,
} from "@aponiajs/common";
import { AponiaFactory, createNodeHost, downloadFile } from "./index.ts";

@Controller("greetings")
class GreetingController {
  @Get()
  index(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("hello/:name")
  hello(@Param("name") name: string): { readonly message: string } {
    return { message: `hello ${name}` };
  }

  @Post("echo")
  echo(@Body() body: unknown): unknown {
    return body;
  }

  @Get("whoami")
  whoami(@Ip() ip: string | undefined): { readonly ip: string | null } {
    return { ip: ip ?? null };
  }

  @Get("stream")
  stream(): Response {
    // A bare stream is JSON-encoded by the shared static fast dispatch (a
    // pre-existing core gap, not a Node behavior); a stream wrapped in a
    // Response is the shape the framework streams.
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode("one-"));
          controller.enqueue(encoder.encode("two"));
          controller.close();
        },
      }),
    );
  }

  @HttpCode(204)
  @Get("empty")
  empty(): void {}

  @Get("file")
  file(@ResponseSettings() settings: ResponseSettingsState): Response {
    return downloadFile(settings, join(import.meta.dir, "index.ts"), "index.ts");
  }
}

@Module({ controllers: [GreetingController] })
class ListenerModule {}

@Injectable()
class HeaderMiddleware implements AponiaMiddleware {
  use(context: RouteContext, next: () => Promise<unknown>): unknown {
    context.set.headers["x-middleware"] = "yes";
    return next();
  }
}

@Injectable()
class ArrayHeaderMiddleware implements AponiaMiddleware {
  use(context: RouteContext, next: () => Promise<unknown>): unknown {
    context.set.headers["x-multi"] = ["a", "b"];
    return next();
  }
}

@Injectable()
class PlainShortCircuitMiddleware implements AponiaMiddleware {
  use(_context: RouteContext, _next: () => Promise<unknown>): unknown {
    // A short-circuit without any mutated settings: the answer passes
    // through untouched.
    return new Response("plain-short", { status: 201 });
  }
}

@Injectable()
class ShortCircuitMiddleware implements AponiaMiddleware {
  use(context: RouteContext, _next: () => Promise<unknown>): unknown {
    context.set.headers["x-short"] = "circuit";
    return new Response("short", { status: 202 });
  }
}

@Injectable()
class SilentMiddleware implements AponiaMiddleware {
  use(): unknown {
    // Neither a response nor `next()`: the chain ends with nothing routed.
    return undefined;
  }
}

@Injectable()
class StatusOnlyMiddleware implements AponiaMiddleware {
  use(context: RouteContext, next: () => Promise<unknown>): unknown {
    // A status with no headers: the settings mutated, but there is no header
    // to carry onto the route's answer.
    context.set.status = 201;
    return next();
  }
}

@Controller("mw")
class MwController {
  @Get("header")
  header(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("route-wins")
  routeWins(@ResponseSettings() settings: ResponseSettingsState): { readonly ok: boolean } {
    settings.headers["x-middleware"] = "route";
    return { ok: true };
  }

  @Get("array")
  array(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("short")
  short(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("plain-short")
  plainShort(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("silent")
  silent(): { readonly ok: boolean } {
    return { ok: true };
  }

  @Get("status")
  status(): { readonly ok: boolean } {
    return { ok: true };
  }
}

@Module({
  controllers: [MwController],
  providers: [
    HeaderMiddleware,
    ArrayHeaderMiddleware,
    ShortCircuitMiddleware,
    PlainShortCircuitMiddleware,
    SilentMiddleware,
    StatusOnlyMiddleware,
  ],
})
class MwModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(HeaderMiddleware).forRoutes("/mw/header", "/mw/route-wins");
    consumer.apply(ArrayHeaderMiddleware).forRoutes("/mw/array");
    consumer.apply(ShortCircuitMiddleware).forRoutes("/mw/short");
    consumer.apply(PlainShortCircuitMiddleware).forRoutes("/mw/plain-short");
    consumer.apply(SilentMiddleware).forRoutes("/mw/silent");
    consumer.apply(StatusOnlyMiddleware).forRoutes("/mw/status");
  }
}

function tamperedResponse(kind: "headers" | "body"): Response {
  const response = new Response("ok");
  Object.defineProperty(response, kind, {
    get() {
      throw new Error("boom");
    },
  });
  return response;
}

@Controller("probe")
class ProbeController {
  @Get("bad-headers")
  badHeaders(): Response {
    return tamperedResponse("headers");
  }

  @Get("bad-body")
  badBody(): Response {
    return tamperedResponse("body");
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

/** Reads the first bytes a raw upgrade attempt receives, then closes. */
function rawUpgrade(port: number, path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("Timed out waiting for an upgrade refusal."));
    }, 5000);
    socket.once("data", (chunk) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(chunk.toString("utf8"));
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function listenOnFreePort(
  application: Awaited<ReturnType<typeof AponiaFactory.create>>,
): Promise<{ readonly url: string; readonly port: number }> {
  await application.listen(0);
  const url = new URL(application.getUrl());
  return { url: application.getUrl(), port: Number(url.port) };
}

describe("the Node listener", () => {
  test("binds a port, answers routes over the wire, and states the Node server", async () => {
    const application = await AponiaFactory.create(ListenerModule, { logger: false });
    try {
      expect(application.getHttpServer()).toBeUndefined();
      expect(application.platform).toBe("node");

      const { url, port } = await listenOnFreePort(application);
      expect(port).toBeGreaterThan(0);

      const server = application.getHttpServer() as {
        readonly address: () => unknown;
        readonly close: unknown;
      };
      expect(typeof server.address).toBe("function");
      expect(typeof server.close).toBe("function");

      const response = await fetch(`${url}/greetings`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });

      const named = await fetch(`${url}/greetings/hello/ada`);
      expect(await named.json()).toEqual({ message: "hello ada" });

      const missing = await fetch(`${url}/greetings/missing`);
      expect(missing.status).toBe(404);
    } finally {
      await application.close();
    }
  });

  test("streams a request body through without buffering it whole", async () => {
    const application = await AponiaFactory.create(ListenerModule, { logger: false });
    try {
      const { url } = await listenOnFreePort(application);
      const payload = JSON.stringify({ name: "streamed" });
      const response = await fetch(`${url}/greetings/echo`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ name: "streamed" });
    } finally {
      await application.close();
    }
  });

  test("streams a response body out and answers HEAD and 204 without one", async () => {
    const application = await AponiaFactory.create(ListenerModule, { logger: false });
    try {
      const { url } = await listenOnFreePort(application);

      const streamed = await fetch(`${url}/greetings/stream`);
      expect(streamed.status).toBe(200);
      expect(await streamed.text()).toBe("one-two");

      const head = await fetch(`${url}/greetings`, { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(await head.text()).toBe("");

      const empty = await fetch(`${url}/greetings/empty`);
      expect(empty.status).toBe(204);
      expect(await empty.text()).toBe("");
    } finally {
      await application.close();
    }
  });

  test("answers @Ip() from the socket address over the wire and undefined in-process", async () => {
    const application = await AponiaFactory.create(ListenerModule, { logger: false });
    try {
      const inProcess = await application.handle(new Request("http://localhost/greetings/whoami"));
      expect(await inProcess.json()).toEqual({ ip: null });

      const { port } = await listenOnFreePort(application);
      const overWire = await fetch(`http://127.0.0.1:${port}/greetings/whoami`);
      const wired = (await overWire.json()) as { readonly ip: string | null };
      // The listener binds dual-stack, so an IPv4 client appears in its
      // IPv6-mapped form; the address is the socket's, unnormalized.
      expect(wired.ip).not.toBeNull();
      expect(["127.0.0.1", "::ffff:127.0.0.1"]).toContain(wired.ip as string);

      const stated = await application.handle(new Request("http://localhost/greetings/whoami"), {
        ip: "203.0.113.7",
      });
      expect(await stated.json()).toEqual({ ip: "203.0.113.7" });
    } finally {
      await application.close();
    }
  });

  test("embeds in a server the caller owns through toNodeRequestListener", async () => {
    const { toNodeRequestListener } = await import("./application/application.ts");
    const application = await AponiaFactory.create(ListenerModule, { logger: false });
    const server = createServer(toNodeRequestListener(application));
    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const port = (server.address() as { readonly port: number }).port;
      const response = await fetch(`http://127.0.0.1:${port}/greetings/hello/embedded`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ message: "hello embedded" });
      const missing = await fetch(`http://127.0.0.1:${port}/nowhere`);
      expect(missing.status).toBe(404);
    } finally {
      await application.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test("serves a download with a disposition and a content type", async () => {
    const application = await AponiaFactory.create(ListenerModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/greetings/file"));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-disposition")).toContain("index.ts");
      // `.ts` has no entry in the maintained MIME table, so the download
      // answers the documented fallback rather than no content type.
      expect(response.headers.get("content-type")).toBe("application/octet-stream");
      expect((await response.text()).length).toBeGreaterThan(0);
    } finally {
      await application.close();
    }
  });
});

describe("the Node host without ws", () => {
  test("answers HTTP and refuses a gateway graph without the peer", async () => {
    const { WebSocketGateway, SubscribeMessage, MessageBody } = await import("@aponiajs/common");
    @WebSocketGateway("/ws")
    class Gateway {
      @SubscribeMessage("ping")
      ping(@MessageBody() data: unknown): unknown {
        return data;
      }
    }
    @Module({ providers: [Gateway] })
    class GatewayModule {}

    const host = createNodeHost(null);
    expect(host.capabilities).not.toContain("websockets");
    expect("mountGateway" in host).toBe(false);

    const { createBootstrapFactory } = await import("./application/bootstrap.ts");
    try {
      await createBootstrapFactory(host).create(GatewayModule, { logger: false });
      throw new Error("Expected the boot to refuse the gateway.");
    } catch (error) {
      expect((error as { readonly code?: unknown }).code).toBe("UNSUPPORTED_PLATFORM_FEATURE");
    }
  });
});

describe("the Node package surface", () => {
  test("contains no Bun API in its shipped source", async () => {
    const glob = new Bun.Glob("src/**/*.ts");
    const offenders: string[] = [];
    for await (const path of glob.scan({ cwd: "packages/platform-node", onlyFiles: true })) {
      if (path.endsWith(".spec.ts")) {
        continue;
      }
      const source = await Bun.file(`packages/platform-node/${path}`).text();
      if (/\bBun\s*\./.test(source) || /from\s+"bun(?::|\/)?/.test(source)) {
        offenders.push(path);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("static assets on Node", () => {
  test("serves a file with content type, last-modified, and cache headers", async () => {
    const directory = await mkdtemp(join(tmpdir(), "aponia-node-static-"));
    try {
      await writeFile(join(directory, "app.css"), "body { color: red; }\n");
      await writeFile(join(directory, "index.html"), "<!doctype html><title>hi</title>\n");
      const application = await AponiaFactory.create(ListenerModule, {
        logger: false,
        staticAssets: [{ prefix: "/assets", root: directory, maxAge: 60 }],
      });
      try {
        const file = await application.handle(new Request("http://localhost/assets/app.css"));
        expect(file.status).toBe(200);
        expect(file.headers.get("content-type")).toBe("text/css; charset=utf-8");
        expect(file.headers.get("cache-control")).toBe("public, max-age=60");
        expect(file.headers.get("last-modified")).not.toBeNull();
        expect(await file.text()).toBe("body { color: red; }\n");

        const index = await application.handle(new Request("http://localhost/assets/"));
        expect(index.status).toBe(200);
        expect(index.headers.get("content-type")).toBe("text/html; charset=utf-8");
        // The body is read so the file stream is consumed while the file
        // exists; an unread stream leaves its open until after cleanup.
        expect(await index.text()).toContain("<title>hi</title>");

        const missing = await application.handle(new Request("http://localhost/assets/nope.css"));
        expect(missing.status).toBe(404);

        // A caller-stated path bypasses URL normalization, so the resolver's
        // own traversal guard is what refuses the escape.
        const traversal = await application.handle(new Request("http://localhost/assets/x"), {
          path: "/assets/../secret.txt",
        });
        expect(traversal.status).toBe(404);
      } finally {
        await application.close();
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("answers a byte range with 206 and an unsatisfiable one with 416", async () => {
    const directory = await mkdtemp(join(tmpdir(), "aponia-node-range-"));
    try {
      await writeFile(join(directory, "data.txt"), "0123456789");
      const application = await AponiaFactory.create(ListenerModule, {
        logger: false,
        staticAssets: [{ prefix: "/assets", root: directory }],
      });
      try {
        const ranged = await application.handle(
          new Request("http://localhost/assets/data.txt", {
            headers: { range: "bytes=2-5" },
          }),
        );
        expect(ranged.status).toBe(206);
        expect(ranged.headers.get("content-range")).toBe("bytes 2-5/10");
        expect(ranged.headers.get("content-length")).toBe("4");
        expect(ranged.headers.get("accept-ranges")).toBe("bytes");
        expect(await ranged.text()).toBe("2345");

        const pastEnd = await application.handle(
          new Request("http://localhost/assets/data.txt", {
            headers: { range: "bytes=20-30" },
          }),
        );
        expect(pastEnd.status).toBe(416);
        expect(pastEnd.headers.get("content-range")).toBe("bytes */10");
      } finally {
        await application.close();
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("middleware on Node", () => {
  test("carries middleware headers onto the route answer, and the route wins a clash", async () => {
    const application = await AponiaFactory.create(MwModule, { logger: false });
    try {
      const headed = await application.handle(new Request("http://localhost/mw/header"));
      expect(headed.status).toBe(200);
      expect(headed.headers.get("x-middleware")).toBe("yes");

      const routeWins = await application.handle(new Request("http://localhost/mw/route-wins"));
      expect(routeWins.headers.get("x-middleware")).toBe("route");

      const array = await application.handle(new Request("http://localhost/mw/array"));
      expect(array.headers.get("x-multi")).toBe("a, b");
    } finally {
      await application.close();
    }
  });

  test("applies the short-circuit response with the middleware settings", async () => {
    const application = await AponiaFactory.create(MwModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/mw/short"));
      expect(response.status).toBe(202);
      expect(response.headers.get("x-short")).toBe("circuit");
      expect(await response.text()).toBe("short");

      const plain = await application.handle(new Request("http://localhost/mw/plain-short"));
      expect(plain.status).toBe(201);
      expect(plain.headers.has("x-short")).toBe(false);
      expect(await plain.text()).toBe("plain-short");
    } finally {
      await application.close();
    }
  });

  test("answers 404 when a middleware ends the chain without a response", async () => {
    const application = await AponiaFactory.create(MwModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/mw/silent"));
      expect(response.status).toBe(404);
    } finally {
      await application.close();
    }
  });

  test("never lets a middleware status reach the route answer", async () => {
    const application = await AponiaFactory.create(MwModule, { logger: false });
    try {
      const response = await application.handle(new Request("http://localhost/mw/status"));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
    } finally {
      await application.close();
    }
  });

  test("answers a trailing-slash path through the route it trims to", async () => {
    const application = await AponiaFactory.create(ListenerModule, { logger: false });
    try {
      // The parameter route is not static-eligible, so the request reaches
      // the router, which tries the path with its trailing slash trimmed.
      const response = await application.handle(
        new Request("http://localhost/greetings/hello/ada/"),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ message: "hello ada" });
    } finally {
      await application.close();
    }
  });
});

describe("createNative and the listener edges", () => {
  test("createNative returns the native application with a working fetch", async () => {
    const native = await AponiaFactory.createNative(ListenerModule, { logger: false });
    const response = await native.fetch(new Request("http://localhost/greetings"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  test("answers a trailing-slash static route from the compiled table", async () => {
    const application = await AponiaFactory.create(ListenerModule, { logger: false });
    try {
      const { url } = await listenOnFreePort(application);
      const response = await fetch(`${url}/greetings/`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
    } finally {
      await application.close();
    }
  });

  test("runs the request pipeline over the listener when CORS is configured", async () => {
    const application = await AponiaFactory.create(ListenerModule, {
      logger: false,
      cors: { origin: "https://app.test" },
    });
    try {
      const { url } = await listenOnFreePort(application);
      const response = await fetch(`${url}/greetings`, {
        headers: { origin: "https://app.test" },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBe("https://app.test");
    } finally {
      await application.close();
    }
  });

  test("answers a 500 when the response cannot be written", async () => {
    const application = await AponiaFactory.create(ProbeModule, { logger: false });
    try {
      const { url } = await listenOnFreePort(application);
      const response = await fetch(`${url}/probe/bad-headers`);
      expect(response.status).toBe(500);
      expect(response.headers.get("content-type")).toBe("application/problem+json");
      const problem = (await response.json()) as { readonly code?: unknown };
      expect(problem.code).toBe("INTERNAL_SERVER_ERROR");
    } finally {
      await application.close();
    }
  });

  test("destroys the socket when the headers are out but the body fails", async () => {
    const application = await AponiaFactory.create(ProbeModule, { logger: false });
    try {
      const { url } = await listenOnFreePort(application);
      let rejected: unknown;
      try {
        await fetch(`${url}/probe/bad-body`);
      } catch (error) {
        rejected = error;
      }
      expect(rejected).toBeInstanceOf(Error);
    } finally {
      await application.close();
    }
  });

  test("listens without ws and refuses an upgrade with 404", async () => {
    const { createBootstrapFactory } = await import("./application/bootstrap.ts");
    const application = await createBootstrapFactory(createNodeHost(null)).create(ListenerModule, {
      logger: false,
    });
    try {
      const { port } = await listenOnFreePort(application);
      const plain = await fetch(`http://127.0.0.1:${port}/greetings`);
      expect(plain.status).toBe(200);
      const refusal = await rawUpgrade(port, "/ws");
      expect(refusal.startsWith("HTTP/1.1 404")).toBe(true);
    } finally {
      await application.close();
    }
  });
});
