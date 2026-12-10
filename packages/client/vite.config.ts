import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    alias: {
      "@aponiajs/common": new URL("../common/src/index.ts", import.meta.url).pathname,
      "@aponiajs/compiler": new URL("../compiler/src/index.ts", import.meta.url).pathname,
      "@aponiajs/core": new URL("../core/src/index.ts", import.meta.url).pathname,
      "@aponiajs/platform-elysia": new URL("../platform-elysia/src/index.ts", import.meta.url)
        .pathname,
      "@aponiajs/platform-hono": new URL("../platform-hono/src/index.ts", import.meta.url).pathname,
      "@aponiajs/platform-h3": new URL("../platform-h3/src/index.ts", import.meta.url).pathname,
    },
    globals: true,
    include: ["test/**/*.conformance.ts"],
  },
  pack: {
    // The build reads a tsconfig without the workspace `paths` the test lane
    // needs. With them, the declaration emitter follows those mappings into the
    // other packages' sources and writes a `.d.ts` beside every file it finds.
    tsconfig: "tsconfig.build.json",
    dts: true,
    exports: {
      customExports: {
        ".": { types: "./dist/index.d.mts", default: "./dist/index.mjs" },
      },
    },
    deps: {
      neverBundle: ["@aponiajs/common"],
    },
  },
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  fmt: {},
});
