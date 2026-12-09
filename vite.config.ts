import { defineConfig } from "vite";
import basicSsl from "@vitejs/plugin-basic-ssl";

// HTTPS + LAN host so a Quest on the same Wi-Fi can open the dev server
// (WebXR requires a secure context).
export default defineConfig(({ command }) => ({
  base: process.env.BASE_PATH ?? "/",
  plugins: command === "serve" && !process.env.NO_HTTPS ? [basicSsl()] : [],
  server: { host: true },
  optimizeDeps: { exclude: ["replicad-opencascadejs"] },
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
}));
