import { describe, expect, it } from "vitest"
import { isIncompleteSnapshot, SNAPSHOT_VERSION } from "./db-snapshot"

describe("isIncompleteSnapshot", () => {
  it("signale les exports d'un ancien format", () => {
    expect(isIncompleteSnapshot('{"version":2,"tables":{}}')).toBe(true)
    expect(isIncompleteSnapshot('{"version":3,"tables":{}}')).toBe(false)
    expect(isIncompleteSnapshot(JSON.stringify({ version: SNAPSHOT_VERSION, tables: {} }))).toBe(false)
  })
  it("laisse l'import traiter un fichier illisible", () => {
    expect(isIncompleteSnapshot("pas du json")).toBe(false)
    expect(isIncompleteSnapshot("{}")).toBe(false)
  })
})
