import { Readable } from "node:stream";
import type { ResponseSettingsState } from "@aponiajs/common";
import { contentDisposition, type DownloadFileOptions } from "@aponiajs/common";
import { fileReadStream } from "../host/static-assets.ts";
import { mimeTypeForPath } from "./mime-types.ts";

/**
 * Names a download and returns the response the platform streams.
 *
 * The handler sets the disposition through `@ResponseSettings()` and returns
 * this response; the content type comes from the maintained MIME table, and
 * the file streams from disk. Range support stays the caller's: unlike a
 * static asset, a download has no request in hand here, so a ranged download
 * is served whole.
 *
 * @param settings - the `@ResponseSettings()` object the kernel passes.
 * @param path - the file to stream, as the filesystem reads it.
 * @param filename - the name the client saves or renders, encoded per RFC 8187.
 * @param options - `attachment` (the default) or `inline`.
 * @returns The response the runtime streams.
 * @throws TypeError when `filename` carries a path separator, a line break, or a NUL.
 *
 * @example
 * ```ts
 * download(@ResponseSettings() settings: ResponseSettingsState) {
 *   return downloadFile(settings, "./report.pdf", "report.pdf");
 * }
 * ```
 */
export function downloadFile(
  settings: ResponseSettingsState,
  path: string,
  filename: string,
  options?: DownloadFileOptions,
): Response {
  settings.headers["content-disposition"] = contentDisposition(
    options?.disposition ?? "attachment",
    filename,
  );
  const stream = fileReadStream(path);
  if (stream === undefined) {
    throw new Error(`Cannot open the download file: ${path}`);
  }
  // A web stream is the body `Response` types on both runtimes; a Node
  // stream is accepted by Bun's `Response` only.
  return new Response(Readable.toWeb(stream), {
    headers: { "content-type": mimeTypeForPath(path) },
  });
}
