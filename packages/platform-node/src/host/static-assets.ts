import { createReadStream, openSync, statSync, type ReadStream } from "node:fs";
import { Readable } from "node:stream";
import {
  answerStaticAsset,
  resolveStaticAssetPath,
  type StaticAssetsOptions,
  type StaticFileOpener,
} from "@aponiajs/common";
import { mimeTypeForPath } from "../routing/mime-types.ts";

/**
 * Opens one file for streaming and returns a stream reading from the opened
 * descriptor, or `undefined` when the file cannot be opened.
 *
 * Opening first matters: a stream created from a path opens lazily under Bun,
 * so a file deleted between the response being built and being read fails the
 * open with an unhandled stream error; a descriptor opened here stays valid
 * even after the path is unlinked, and a failure to open is a plain
 * `undefined` the caller answers as a missing file.
 */
export function fileReadStream(
  path: string,
  options?: { readonly start?: number; readonly end?: number },
): ReadStream | undefined {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    return undefined;
  }
  return createReadStream(path, { ...options, fd });
}

/**
 * Answers one request from a static directory on Node, or declines it.
 *
 * The shared `answerStaticAsset` owns the path rule and the cache and
 * modification headers; the Node opener supplies the streaming body, the
 * modification time from `stat`, and the content type from the maintained MIME
 * table, because a Node stream carries no type of its own. A `Range` request
 * is answered here instead: the shared answer cannot range a body the opener
 * already streamed, so the range path resolves and stats the file itself and
 * answers `206` for one satisfiable range, `416` for an unsatisfiable one,
 * with the same headers the shared answer would have set.
 *
 * @param pathname - The request path, without a query string.
 * @param options - The directory, prefix, index, and cache policy.
 * @param request - The request, read for a `Range` header.
 * @returns The response, or `undefined` when the request names no file.
 */
export async function answerNodeStaticAsset(
  pathname: string,
  options: StaticAssetsOptions,
  request: Request,
): Promise<Response | undefined> {
  const range = request.headers.get("range");
  if (range !== null) {
    const ranged = answerRange(pathname, options, range);
    if (ranged !== undefined) {
      return ranged;
    }
  }
  return await answerStaticAsset(pathname, options, nodeStaticOpener);
}

/** Opens one resolved path with a Node file stream. */
export const nodeStaticOpener: StaticFileOpener = (path) => {
  let stat: { readonly mtimeMs: number; readonly isFile: () => boolean } | undefined;
  try {
    stat = statSync(path);
  } catch {
    return { body: "", exists: false };
  }
  if (!stat.isFile()) {
    return { body: "", exists: false };
  }
  const stream = fileReadStream(path);
  if (stream === undefined) {
    return { body: "", exists: false };
  }
  return {
    // A web stream is the body the shared contract types: a Node stream is
    // not a `BodyInit`, even though Bun's `Response` accepts one at runtime.
    body: Readable.toWeb(stream),
    exists: true,
    lastModified: stat.mtimeMs,
    contentType: mimeTypeForPath(path),
  };
};

/**
 * Answers one satisfiable byte range, or `undefined` when the request names
 * no file or the range header is not a single range worth answering.
 *
 * Only one `bytes=start-end` range is served; a malformed or multi-range
 * header falls through to the full-file answer, and a range that starts past
 * the end of the file answers `416` with the `Content-Range` the client needs
 * to retry.
 */
function answerRange(
  pathname: string,
  options: StaticAssetsOptions,
  range: string,
): Response | undefined {
  const parsed = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (parsed === null) {
    return undefined;
  }
  const startText = parsed[1]!;
  const endText = parsed[2]!;
  if (startText === "" && endText === "") {
    return undefined;
  }
  const path = resolveStaticAssetPath(pathname, options);
  if (path === undefined) {
    return undefined;
  }
  let stat: { readonly mtimeMs: number; readonly size: number; readonly isFile: () => boolean };
  try {
    stat = statSync(path);
  } catch {
    return undefined;
  }
  if (!stat.isFile()) {
    return undefined;
  }
  const size = stat.size;
  const start = startText === "" ? Math.max(size - Number(endText), 0) : Number(startText);
  const end = endText === "" ? size - 1 : Math.min(Number(endText), size - 1);
  const headers = new Headers();
  if (options.maxAge !== undefined) {
    headers.set("cache-control", `public, max-age=${options.maxAge}`);
  }
  headers.set("last-modified", new Date(stat.mtimeMs).toUTCString());
  headers.set("content-type", mimeTypeForPath(path));
  headers.set("accept-ranges", "bytes");
  if (start >= size || start > end) {
    headers.set("content-range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  headers.set("content-range", `bytes ${start}-${end}/${size}`);
  headers.set("content-length", String(end - start + 1));
  const stream = fileReadStream(path, { start, end });
  if (stream === undefined) {
    return undefined;
  }
  return new Response(Readable.toWeb(stream), { status: 206, headers });
}
