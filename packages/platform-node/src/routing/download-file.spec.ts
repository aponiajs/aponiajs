import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadFile } from "./download-file.ts";

async function withDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "aponia-node-download-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe("download file", () => {
  test("sets the disposition and the content type and streams the file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "aponia-node-download-"));
    try {
      const path = join(directory, "report.json");
      await writeFile(path, '{"ok":true}');
      const settings = { status: undefined, headers: {} as Record<string, string> };
      const response = downloadFile(settings, path, "report.json");
      expect(settings.headers["content-disposition"]).toContain(
        'attachment; filename="report.json"',
      );
      expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
      expect(await response.text()).toBe('{"ok":true}');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("encodes a filename with a space and honors the inline disposition", async () => {
    await withDirectory(async (directory) => {
      const settings = { status: undefined, headers: {} as Record<string, string> };
      // The file is never opened: the disposition is set before the open.
      // The probe lives in a fresh private directory, never under a
      // predictable path in the shared temp dir.
      expect(() =>
        downloadFile(settings, join(directory, "no-such-file.bin"), "my report.pdf", {
          disposition: "inline",
        }),
      ).toThrow(/Cannot open the download file/);
      expect(settings.headers["content-disposition"]).toContain('inline; filename="my report.pdf"');
    });
  });

  test("throws when the file cannot be opened", async () => {
    await withDirectory(async (directory) => {
      const settings = { status: undefined, headers: {} as Record<string, string> };
      expect(() =>
        downloadFile(settings, join(directory, "no-such-file.bin"), "missing.bin"),
      ).toThrow(/Cannot open the download file/);
    });
  });
});
