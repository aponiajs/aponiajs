# Files

Use a multipart upload when a client sends a file to a controller. Use a download response when the controller serves a file under a name the client can save. Use static assets for a public directory whose files need no controller.

## Uploads

Elysia parses `multipart/form-data` into an object with named parts. Declare the file field in the route's `body` schema. `@Body()` receives the parsed object and `@Body("file")` receives just the `File`. `@UploadedFile()` and `@UploadedFiles()` are aliases for `@Body("file")` and `@Body("files")`. Both use the same schema and request body.

| Declaration                                               | Binding or validation result                                                 |
| --------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `body: t.Object({ file: t.File() })`                      | `@Body()` receives `{ file }`. The field is a Web `File`.                    |
| `@Body("file")` or `@UploadedFile()` with the same schema | The parameter receives the `File` directly.                                  |
| `body: t.Object({ files: t.Files() })`                    | `@Body()` receives an object with a `File[]` under `files`.                  |
| `@UploadedFiles()` with that array schema                 | The parameter receives the `File[]` directly.                                |
| `body: t.Form({ file: t.File() })`                        | `@Body()` receives the parsed form and its named `File` part.                |
| `body: t.File()`                                          | `422` with `Expected kind 'File'`. Both `expected` and `found` are `"File"`. |

Register the following controller in a module. Send one part named `file` to `POST /files/single` to get its `name` and `size`. Send parts named `files` to `POST /files/many` to get their `count`.

```ts
import { Body, Controller, Post } from "@aponiajs/common";
import { t } from "elysia";

@Controller("files")
export class FilesController {
  @Post("single", { body: t.Object({ file: t.File({ maxSize: "3m" }) }) })
  upload(@Body() body: { file: File }) {
    return { name: body.file.name, size: body.file.size };
  }

  @Post("many", { body: t.Object({ files: t.Files() }) })
  uploadMany(@Body("files") files: File[]) {
    return { count: files.length };
  }
}
```

### The type is the filename

The multipart parser derives `file.type` from the filename the client chose. The part's declared media type is discarded. For example, `photo.png` yields `image/png` even if the part declared `text/plain`. The parser gives `notes.txt` the value `text/plain;charset=utf-8`, an extensionless name `""`, and a `.xyz` name `chemical/x-xyz`.

Treat `file.type` as client-controlled metadata. Use `t.File({ type })` or inspect the bytes in the handler when the format matters. The examples above were observed on Bun 1.4.2 with Elysia 2.0.0-rc.4 through raw Elysia and AponiaJS.

### The shape that refuses

`t.File()` expects a `File` value. A multipart request produces an object even when it has just one part, so `body: t.File()` rejects the request. Declare the file inside `t.Object()` or `t.Form()` and use `t.Files()` for a field with multiple files.

Elysia returns `422` with `application/json` and `type: "validation"`. The default Problem Details mapping leaves Elysia's validation response in place. See [The default filter](./enhancers.md#the-default-filter).

### Limits

Use `minSize` and `maxSize` to reject files outside the accepted size range before the handler runs. These options belong to Elysia's validator.

```ts
@Post("upload", { body: t.Object({ file: t.File({ minSize: "1k", maxSize: "3m" }) }) })
```

The `type` option checks the file signature. It suits formats with recognizable signatures, such as images, audio, video, and archives. A plain-text upload declared as `text/plain` fails `t.File({ type: "text/plain" })` with `has invalid file type` when the bytes have no signature. Check text and application-specific content in the handler. `t.File()` has no enforced `extension` option.

Run `bun run example:files` to try the [upload example](../../examples/files/README.md), including the whole-body rejection.

## Downloads

On Elysia, returning a `File`, `Bun.file(...)`, or Elysia `file(...)` streams a file with a detected media type and range support. To send a save name, use `file()`. It sets `Content-Disposition` and hands the file back to the platform. This matters for non-ASCII names because placing a code point above `U+00FF` directly in the header can cause `application.handle()` to reject with `TypeError` before it produces a response.

This controller responds to `GET /reports/measurements` with a CSV attachment named `measurements.csv`. Save the controller as `src/report.controller.ts` and the CSV as `data/measurements.csv`. The server resolves the path from the controller file so the response works from any working directory.

```ts
import { Controller, Get, ResponseSettings, type ResponseSettingsState } from "@aponiajs/common";
import { file } from "@aponiajs/platform-elysia";
import { resolve } from "node:path";

const reportPath = resolve(import.meta.dir, "../data/measurements.csv");

@Controller("reports")
export class ReportController {
  @Get("measurements")
  read(@ResponseSettings() set: ResponseSettingsState) {
    return file(set, reportPath, "measurements.csv");
  }
}
```

On Elysia, the helper returns the value Elysia will stream. Elysia retains content-type detection and range handling. The same helper is exported by `@aponiajs/platform-hono` and `@aponiajs/platform-h3`, where it returns a `Response` backed by `Bun.file(path)`, and by `@aponiajs/platform-node`, where it streams from an opened file descriptor. Deno has no `file()` helper yet.

All four platforms use `contentDisposition` from `@aponiajs/common`. It produces a quoted ASCII `filename` per RFC 6266 and a UTF-8 percent-encoded `filename*` per RFC 8187. Both parameters are present for ASCII names too. The default disposition is `attachment`. Pass `{ disposition: "inline" }` as the fourth argument when the browser should display the content. A name containing a line break, NUL, or a path separator throws `TypeError`.

The helper defers file access until streaming, outside the route's error mapping. A missing file can produce the server's `500` over a socket. With `application.handle()` the failure surfaces when the caller reads the response body. For a route that accepts a report ID, look up the ID in application records and return `404` before streaming if the report is missing. Keep filesystem paths under application control.

## Static assets

Use `staticAssets` in the application options to serve public files on Elysia, Hono, H3, or Node. Deno does not mount static assets; declaring them there fails boot with `UNSUPPORTED_PLATFORM_FEATURE`. The platforms share path resolution and response headers. Each platform opens the file through its own runtime.

```ts
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { AppModule } from "./app.module.ts";

const application = await AponiaFactory.create(AppModule, {
  staticAssets: {
    prefix: "/assets",
    root: "./public",
    maxAge: 60, // cache-control: public, max-age=60
  },
});
```

With this configuration, `GET /assets/style.css` serves `./public/style.css` when it exists. The response includes `Cache-Control: public, max-age=60`.

| Field    | Behavior                                                                 |
| -------- | ------------------------------------------------------------------------ |
| `prefix` | Mounts files at this public path. Use `/` for the root.                  |
| `root`   | Names the directory that contains the files.                             |
| `index`  | Names the file served for a directory request. Defaults to `index.html`. |
| `maxAge` | Sets the `Cache-Control` max age in seconds when supplied.               |

Pass an array to serve several directories. The resolver checks entries in declaration order.

```ts
const application = await AponiaFactory.create(AppModule, {
  staticAssets: [
    { prefix: "/assets", root: "./public", maxAge: 3600 },
    { prefix: "/downloads", root: "./downloads" },
  ],
});
```

Static assets are public. A matching file answers before plugins, middleware, guards, interceptors, and filters. If a file and a controller share a path, the file wins. A miss falls through to the router. Choose a distinct static prefix when controllers should keep their paths. The application's `prefix` does not change the static prefix.

The resolver rejects a path outside the prefix, a parent-directory segment (`..`, including percent-encoded forms), a backslash, a NUL, or a malformed percent escape. If no route answers the request, the runtime returns its normal `404`. A served file carries the runtime's media type, `Last-Modified`, and any configured `Cache-Control`. This feature leaves range and conditional handling to the runtime and adds no `ETag` or `Range` handling of its own. A custom host without `mountStaticAssets` fails boot with `UNSUPPORTED_PLATFORM_FEATURE`.

### Native escape hatches

On Elysia, choose the native plugin when you need Elysia's own lifecycle hooks. Choose a Bun directory route when you need Bun's native handling of range requests and validators.

| Path                           | Setup                                                           | Request handling                                                                                                           |
| ------------------------------ | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `@elysia/static` via `plugins` | Install `@elysia/static` in the application.                    | Elysia runs its native hooks. Plugin routes sit outside AponiaJS's compiled enhancers and default Problem Details mapping. |
| Bun native directory route     | Set `native["~config"].serve.routes` through `configureNative`. | Bun handles the request outside Elysia. A miss returns a bare `404` without a content type.                                |

The Bun directory route checks canonical paths and supports `Last-Modified`, weak `ETag` values, and single-range requests. Resolve the directory from the source file so startup succeeds from any working directory.

```ts
import { resolve } from "node:path";
import type { ElysiaConfigurator } from "@aponiajs/platform-elysia";
import type { Elysia } from "elysia";

export const configureStaticAssets: ElysiaConfigurator<Elysia> = (native) => {
  const config = native["~config"];
  native["~config"] = {
    ...config,
    serve: {
      ...config?.serve,
      routes: {
        ...config?.serve?.routes,
        "/assets/*": { dir: resolve(import.meta.dir, "../public") },
      },
    },
  };
  return native;
};
```

Pass `configureStaticAssets` as `configureNative` when you create the application. End the route pattern in `/*`. The Elysia 2 Bun adapter reads `~config.serve.routes` when it builds the `Bun.serve` routes and overrides any `routes` option passed to `listen()`. A relative `dir` resolves from the process working directory and can fail with `ENOENT` when launched elsewhere.

Run `bun run --cwd examples/files test` to check uploads, downloads, and the native static route. See the [Elysia package](../../packages/platform-elysia/README.md), [Files walkthrough](../learn/09-files.md), and [Native Plugins](../platforms/native-plugins.md).
