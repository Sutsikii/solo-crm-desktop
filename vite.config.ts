import path from "node:path"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

const src = (p: string) => path.resolve(import.meta.dirname, "src", p)

// Les composants viennent de l'ancienne app Next.js : `next/link` et
// `next/navigation` sont remplacés par de petits équivalents React Router
// (src/shims), et `@/` pointe sur src/.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^next\/link$/, replacement: src("shims/next-link.tsx") },
      { find: /^next\/navigation$/, replacement: src("shims/next-navigation.ts") },
      { find: /^@\//, replacement: src("") + "/" },
    ],
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 4000,
  },
})
