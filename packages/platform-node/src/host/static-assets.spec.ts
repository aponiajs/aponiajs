import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerNodeStaticAsset, fileReadStream, nodeStaticOpener } from "./static-assets.ts";

async function withDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "aponia-node-static-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe("node static assets", () => {
  test("opens a file with its type, modification time, and cache headers", async () => {
    await withDirectory(async (directory) => {
      await writeFile(join(directory, "app.css"), "body { color: red; }\n");
      const response = await answerNodeStaticAsset(
        "/assets/app.css",
        { prefix: "/assets", root: directory, maxAge: 60 },
        new Request("http://localhost/assets/app.css"),
      );
      expect(response?.status).toBe(200);
      expect(response?.headers.get("content-type")).toBe("text/css; charset=utf-8");
      expect(response?.headers.get("cache-control")).toBe("public, max-age=60");
      expect(response?.headers.has("last-modified")).toBe(true);
      expect(await response?.text()).toBe("body { color: red; }\n");
    });
  });

  test("declines a missing file and a path outside the prefix", async () => {
    await withDirectory(async (directory) => {
      const options = { prefix: "/assets", root: directory };
      expect(
        await answerNodeStaticAsset(
          "/assets/nope.css",
          options,
          new Request("http://localhost/assets/nope.css"),
        ),
      ).toBeUndefined();
      expect(
        await answerNodeStaticAsset(
          "/other/app.css",
          options,
          new Request("http://localhost/other/app.css"),
        ),
      ).toBeUndefined();
    });
  });

  test("answers one satisfiable range and 416 for one past the end", async () => {
    await withDirectory(async (directory) => {
      await writeFile(join(directory, "data.bin"), "0123456789");
      const options = { prefix: "/assets", root: directory, maxAge: 60 };
      const ranged = await answerNodeStaticAsset(
        "/assets/data.bin",
        options,
        new Request("http://localhost/assets/data.bin", { headers: { range: "bytes=2-5" } }),
      );
      expect(ranged?.status).toBe(206);
      expect(ranged?.headers.get("content-range")).toBe("bytes 2-5/10");
      expect(ranged?.headers.get("content-length")).toBe("4");
      expect(ranged?.headers.get("accept-ranges")).toBe("bytes");
      expect(await ranged?.text()).toBe("2345");

      const pastEnd = await answerNodeStaticAsset(
        "/assets/data.bin",
        options,
        new Request("http://localhost/assets/data.bin", { headers: { range: "bytes=20-30" } }),
      );
      expect(pastEnd?.status).toBe(416);
      expect(pastEnd?.headers.get("content-range")).toBe("bytes */10");
    });
  });

  test("falls through to the full file for a malformed or multi-range header", async () => {
    await withDirectory(async (directory) => {
      await writeFile(join(directory, "data.bin"), "0123456789");
      const options = { prefix: "/assets", root: directory };
      for (const range of ["bytes=0-3, 5-8", "items=0-3", "bytes=-"]) {
        const response = await answerNodeStaticAsset(
          "/assets/data.bin",
          options,
          new Request("http://localhost/assets/data.bin", { headers: { range } }),
        );
        expect(response?.status).toBe(200);
        expect(await response?.text()).toBe("0123456789");
      }
    });
  });

  test("the opener states no file for a missing path or a directory", async () => {
    await withDirectory(async (directory) => {
      expect(nodeStaticOpener(join(directory, "nope.css")).exists).toBe(false);
      expect(nodeStaticOpener(directory).exists).toBe(false);
    });
  });

  test("a stream opened from a descriptor reads after the path is unlinked", async () => {
    await withDirectory(async (directory) => {
      const path = join(directory, "data.txt");
      await writeFile(path, "still-here");
      const stream = fileReadStream(path);
      expect(stream).not.toBeUndefined();
      await rm(path);
      const response = new Response(stream!);
      expect(await response.text()).toBe("still-here");
    });
  });

  test("a ranged request for a missing file, a directory, or an outside path declines", async () => {
    await withDirectory(async (directory) => {
      await writeFile(join(directory, "data.bin"), "0123456789");
      await mkdir(join(directory, "sub"));
      const options = { prefix: "/assets", root: directory };
      const ranged = (pathname: string) =>
        answerNodeStaticAsset(
          pathname,
          options,
          new Request(`http://localhost${pathname}`, { headers: { range: "bytes=0-3" } }),
        );
      // A missing file has no size to range over, a directory is not a file,
      // and a traversal names no path inside the root: each falls through to
      // the full-file answer, which declines them all.
      expect(await ranged("/assets/nope.bin")).toBeUndefined();
      expect(await ranged("/assets/sub")).toBeUndefined();
      expect(await ranged("/assets/../secret.txt")).toBeUndefined();
    });
  });

  test("a root with a trailing slash still resolves", async () => {
    await withDirectory(async (directory) => {
      await writeFile(join(directory, "app.css"), "body { color: red; }\n");
      const response = await answerNodeStaticAsset(
        "/assets/app.css",
        { prefix: "/assets", root: `${directory}/`, maxAge: 60 },
        new Request("http://localhost/assets/app.css"),
      );
      expect(response?.status).toBe(200);
      expect(await response?.text()).toBe("body { color: red; }\n");
    });
  });

  test("fileReadStream states undefined for a path that cannot be opened", async () => {
    // The probe lives in a fresh private directory, never under a predictable
    // path in the shared temp dir: a predictable path lets another local user
    // pre-create the file the opener then reads.
    await withDirectory(async (directory) => {
      expect(fileReadStream(join(directory, "no-such-file.txt"))).toBeUndefined();
    });
  });

  test("temporary directories are created privately with unpredictable names", async () => {
    // Fixture files live in fresh mkdtemp directories, so no other local user
    // can guess the path or read through it: the names differ on every
    // creation, and no group or other permission survives on the directory.
    const first = await mkdtemp(join(tmpdir(), "aponia-node-static-"));
    const second = await mkdtemp(join(tmpdir(), "aponia-node-static-"));
    try {
      expect(first).not.toBe(second);
      expect((await stat(first)).mode & 0o077).toBe(0);
      expect((await stat(second)).mode & 0o077).toBe(0);
    } finally {
      await rm(first, { recursive: true, force: true });
      await rm(second, { recursive: true, force: true });
    }
  });
});
