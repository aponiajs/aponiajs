import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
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
  },
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  fmt: {},
});
