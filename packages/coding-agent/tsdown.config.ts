import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    main: "src/main.ts",
    "diagnostics-worker": "src/core/diagnostics/diagnostics-worker.ts",
  },
  format: "esm",
  platform: "node",
  target: "node24",
  dts: true,
  fixedExtension: false,
  clean: true,
});
