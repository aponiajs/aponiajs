# 09 · Files

**Use when:** a route accepts a file upload or returns a download.

An Elysia controller can receive an uploaded file from a multipart form and send a report as an attachment. In this chapter, you will declare the upload field and set the filename a client sees when downloading the report.

A multipart form arrives as an object whose keys are the names of its parts. Elysia parses each file part into a `File`. Declare the form's shape in the `body` schema, then use `@Body("file")` to select the part the handler needs. The same parameter binding works for other [request body fields](./06-request-parameters.md).

Create `src/files.controller.ts` and add `FilesController` to your root module's `controllers` array. The handler returns the uploaded file's name and size in bytes.

```ts
import { Body, Controller, Post } from "@aponiajs/common";
import { t } from "elysia";

@Controller("files")
export class FilesController {
  @Post({ body: t.Object({ file: t.File() }) })
  upload(@Body("file") file: File) {
    return { name: file.name, size: file.size };
  }
}
```

Start your application, then send a `FormData` request to `POST /files`. Let `fetch` set the `content-type` header so it includes the multipart boundary. Run this client with `bun upload.ts` and adjust the port to match your listener.

```ts
const form = new FormData();
form.set("file", new File(["hello"], "notes.txt"));

const response = await fetch("http://localhost:3000/files", { method: "POST", body: form });
console.log(response.status, await response.json());

export {};
```

The route returns `200` and `{ "name": "notes.txt", "size": 5 }`. A bare `t.File()` as the whole-body schema returns `422` because the parser hands the validator an object. For several files, name the array part in the schema with `t.Object({ files: t.Files() })` and bind it with `@Body("files")`.

## Download

To serve an existing report, add the following imports and `download` method to `FilesController`. The `downloadFile` helper sets an encoded `content-disposition` header and gives Elysia the file to stream. Use an existing local CSV at the path you pass to the helper.

```ts
import { Get, ResponseSettings, type ResponseSettingsState } from "@aponiajs/common";
import { downloadFile } from "@aponiajs/platform-elysia";
```

```ts
@Get("download")
download(@ResponseSettings() set: ResponseSettingsState) {
  return downloadFile(set, "/srv/reports/2026.csv", "2026.csv");
}
```

Open `/files/download` in a browser. The response suggests `2026.csv` as the attachment name. To try both flows with a bundled report, run `bun run example:files` from the repository root. That application serves the upload at `/files/named` and the report at `/files/download` on port `3080`. For upload limits, content checks, and errors when opening a download, see the [files guide](../build/files.md) and the [Elysia adapter README](../../packages/platform-elysia/README.md).

**Previous** [08 · Enhancers](./08-enhancers.md) · **Next** [10 · Lifecycle](./10-lifecycle.md)
