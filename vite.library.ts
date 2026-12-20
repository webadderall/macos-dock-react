import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    outDir: "lib",
    lib: {
      entry: "src/MacDock.tsx",
      name: "MacDock",
      formats: ["es"],
      fileName: () => "index.js",
      cssFileName: "MacDock",
    },
    rolldownOptions: { external: ["react", "react/jsx-runtime"] },
  },
});
