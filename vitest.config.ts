import path from "node:path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: {
    alias: [{ find: /^@\//, replacement: path.resolve(import.meta.dirname, "src") + "/" }],
  },
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // Dates locales des tests (mois, trimestres, échéances) : fuseau de l'utilisateur.
    env: { TZ: "Europe/Paris" },
  },
})
