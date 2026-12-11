import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    alias: {
      "@aponiajs/common": new URL("../common/src/index.ts", import.meta.url).pathname,
      "@aponiajs/core": new URL("../core/src/index.ts", import.meta.url).pathname,
    },
    globals: true,
    include: ["test/**/*.conformance.ts"],
  },
  pack: {
    tsconfig: "tsconfig.build.json",
    dts: true,
    exports: {
      customExports: {
        ".": { types: "./dist/index.d.mts", default: "./dist/index.mjs" },
      },
    },
    deps: {
      neverBundle: ["@aponiajs/common", "@aponiajs/core", "h3", "crossws"],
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
