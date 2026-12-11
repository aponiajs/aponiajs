# @aponiajs/serve-static

```bash
bun add @aponiajs/serve-static@alpha
```

Nest-compatible `ServeStaticModule` for serving static assets and single-page applications. It works identically on Elysia, Hono, and H3 through a platform-neutral request hook. Deno is the exception: that platform does not serve static assets, and its boot refuses a graph that declares `staticAssets` with `UNSUPPORTED_PLATFORM_FEATURE` — serve files through Deno's own static file serving there.

## Usage

```ts
import { Module } from "@aponiajs/common";
import { AponiaFactory } from "@aponiajs/platform-elysia";
import { ServeStaticModule } from "@aponiajs/serve-static";

@Module({
  imports: [
    ServeStaticModule.forRoot({
      rootPath: "./public",
      serveRoot: "/static",
      exclude: ["/api*"],
    }),
  ],
})
class AppModule {}

const app = await AponiaFactory.create(AppModule);
```

`forRoot()` accepts one or more mount options, so several directories can
be served under different prefixes in one registration:
`ServeStaticModule.forRoot({ rootPath: "./public" }, { rootPath: "./assets", serveRoot: "/assets" })`.
Registering with no options throws `INVALID_CONFIGURATION`, and an empty
`rootPath` throws `INVALID_CONFIGURATION_VALUE`.

## Options

Each mount is a `ServeStaticModuleOptions`:

| Option       | Default        | Meaning                                                                                                                                                                                                                                                    |
| ------------ | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rootPath`   | — (required)   | Filesystem directory containing the static files.                                                                                                                                                                                                          |
| `serveRoot`  | `"/"`          | URL prefix where the files are served.                                                                                                                                                                                                                     |
| `exclude`    | —              | Route prefixes or wildcard patterns (for example `"/api*"`) excluded from static serving; excluded paths fall through to the application's routes.                                                                                                         |
| `index`      | `"index.html"` | Index filename served for directory requests, or `false` to disable the directory index.                                                                                                                                                                   |
| `renderPath` | —              | SPA fallback: when no file matches and the path matches `renderPath`, the mount's index file is served instead. `"*"` (or `"(.*)"`) matches every path; a `RegExp` is tested against the path; any other string matches that path and everything under it. |

## Single-page applications

Set `renderPath: "*"` so client-side routes that match no file on disk
receive the index file, and exclude API prefixes so they keep reaching the
application:

```ts
ServeStaticModule.forRoot({
  rootPath: "./dist/client",
  exclude: ["/api*"],
  renderPath: "*",
});
```

## Async registration

Use `forRootAsync()` when the mount options come from injected providers or
an asynchronous source. The factory returns one options object or an array
of mounts:

```ts
import { Module } from "@aponiajs/common";
import { ConfigModule, ConfigService } from "@aponiajs/config";
import { ServeStaticModule } from "@aponiajs/serve-static";

@Module({
  imports: [
    ServeStaticModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        rootPath: config.getOrThrow<string>("STATIC_ROOT"),
        serveRoot: "/static",
      }),
    }),
  ],
})
class AppModule {}
```

## How it works

The module registers a `RequestLifecycleHook` from `@aponiajs/common` and
resolves request paths with common's `resolveStaticAssetPath`, so the same
mount behaves the same on every supported platform. Only `GET` and `HEAD`
requests are considered; when no mount produces a file, the hook returns
nothing and the request continues to the application's routes. Served files
carry a `content-type` from the file extension (HTML, JavaScript, CSS,
JSON, text, SVG, PNG, JPEG, WebP, and ICO are mapped; anything else is
`application/octet-stream`).

See [Files](../../docs/build/files.md) for uploads, downloads, and the
platform `staticAssets` option, and the
[complete package catalog](../../docs/reference/packages.md) for every
package.
