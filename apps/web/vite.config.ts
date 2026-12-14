import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig({
  plugins: [tailwindcss()],
  build: {
    outDir: "dist",
    rollupOptions: {
      onwarn(w, warn) {
        if (w.code !== "MODULE_LEVEL_DIRECTIVE") warn(w);
      },
      output: {
        manualChunks(id) {
          if (id.includes("assistant-ui")) return "assistant";
          if (id.includes("markdown") || id.includes("micromark"))
            return "markdown";
        },
      },
    },
  },
});
