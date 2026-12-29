// Builds Ward's interface for the phone. core/phone/build.ts runs this: the phone's
// server gives out the built files, so the phone never reaches the Vite server.
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  mode: "phone", // src/phone/on.ts reads it
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  publicDir: "phone/public",
  build: {
    outDir: "dist/phone",
    assetsInlineLimit: 0, // the page allows no data: fonts
    chunkSizeWarningLimit: 2000,
    rollupOptions: { input: fileURLToPath(new URL("./phone/index.html", import.meta.url)) },
  },
});
