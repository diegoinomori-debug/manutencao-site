import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [
    react(),
  ],

  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1400,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "spreadsheet", test: /node_modules[/\\](xlsx|cfb)[/\\]/, priority: 20 },
            { name: "firebase", test: /node_modules[/\\](@firebase|firebase)[/\\]/, priority: 15 },
            { name: "vendor", test: /node_modules[/\\]/, minSize: 80000, maxSize: 350000 },
          ],
        },
      },
    },
  },

  server: {
    host: true,
  },
});
