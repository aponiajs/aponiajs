import { defineConfig } from "vite-plus";

export default defineConfig({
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
  },
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  fmt: {},
});
