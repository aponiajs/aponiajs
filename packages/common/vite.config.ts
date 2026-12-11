import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    globals: true,
    include: ["test/**/*.conformance.ts"],
  },
  pack: {
    dts: true,
    exports: {
      customExports: {
        ".": { types: "./dist/index.d.mts", default: "./dist/index.mjs" },
      },
    },
    deps: {
      neverBundle: ["semver"],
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
