import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: { exclude: ["replicad-opencascadejs"] },
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
});
