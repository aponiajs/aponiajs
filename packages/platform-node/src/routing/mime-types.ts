/**
 * The content type a file path states, by extension.
 *
 * Node's standard library ships no MIME table, so the Node platform keeps a
 * small maintained one for the files it serves. It covers the extensions a
 * web application serves; anything else answers `application/octet-stream`
 * rather than no content type, because a response without one leaves the
 * client guessing.
 *
 * @param path - The file path, with its extension.
 * @returns The content type for the path.
 */
export function mimeTypeForPath(path: string): string {
  const dot = path.lastIndexOf(".");
  if (dot < 0) {
    return "application/octet-stream";
  }
  const extension = path.slice(dot + 1).toLowerCase();
  return mimeTypes[extension] ?? "application/octet-stream";
}

/** The extensions the Node platform maps to a content type. */
const mimeTypes: Readonly<Record<string, string>> = Object.freeze({
  avif: "image/avif",
  css: "text/css; charset=utf-8",
  gif: "image/gif",
  htm: "text/html; charset=utf-8",
  html: "text/html; charset=utf-8",
  ico: "image/x-icon",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  js: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  otf: "font/otf",
  pdf: "application/pdf",
  png: "image/png",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  txt: "text/plain; charset=utf-8",
  wasm: "application/wasm",
  webp: "image/webp",
  woff: "font/woff",
  woff2: "font/woff2",
  xml: "application/xml; charset=utf-8",
});
