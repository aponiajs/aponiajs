import { describe, expect, test } from "bun:test";
import { mimeTypeForPath } from "./mime-types.ts";

describe("mime types", () => {
  test("names the common web types", () => {
    expect(mimeTypeForPath("app.css")).toBe("text/css; charset=utf-8");
    expect(mimeTypeForPath("app.js")).toBe("text/javascript; charset=utf-8");
    expect(mimeTypeForPath("app.mjs")).toBe("text/javascript; charset=utf-8");
    expect(mimeTypeForPath("app.json")).toBe("application/json; charset=utf-8");
    expect(mimeTypeForPath("index.html")).toBe("text/html; charset=utf-8");
    expect(mimeTypeForPath("photo.png")).toBe("image/png");
    expect(mimeTypeForPath("photo.jpg")).toBe("image/jpeg");
    expect(mimeTypeForPath("photo.svg")).toBe("image/svg+xml");
    expect(mimeTypeForPath("photo.webp")).toBe("image/webp");
    expect(mimeTypeForPath("doc.pdf")).toBe("application/pdf");
    expect(mimeTypeForPath("font.woff2")).toBe("font/woff2");
    expect(mimeTypeForPath("module.wasm")).toBe("application/wasm");
  });

  test("matches an extension case-insensitively and falls back to octet-stream", () => {
    expect(mimeTypeForPath("APP.CSS")).toBe("text/css; charset=utf-8");
    expect(mimeTypeForPath("notes.txt")).toBe("text/plain; charset=utf-8");
    expect(mimeTypeForPath("source.ts")).toBe("application/octet-stream");
    expect(mimeTypeForPath("no-extension")).toBe("application/octet-stream");
    expect(mimeTypeForPath("archive.tar.gz")).toBe("application/octet-stream");
  });
});
