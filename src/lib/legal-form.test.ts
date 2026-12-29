import { describe, expect, it } from "vitest"
import { legalFormLabel } from "./legal-form"

describe("mention du statut", () => {
  it("affiche EI pour un micro-entrepreneur", () => {
    expect(legalFormLabel("Auto-entrepreneur")).toBe("Entrepreneur individuel (EI)")
    expect(legalFormLabel("Micro-entreprise")).toBe("Entrepreneur individuel (EI)")
    expect(legalFormLabel(null)).toBe("Entrepreneur individuel (EI)")
    expect(legalFormLabel("  ")).toBe("Entrepreneur individuel (EI)")
  })

  it("garde une autre forme juridique", () => {
    expect(legalFormLabel("SASU")).toBe("SASU")
  })
})
