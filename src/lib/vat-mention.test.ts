import { describe, expect, it } from "vitest"
import { vatFranchiseMention } from "./vat-mention"

const CGI = "TVA non applicable, art. 293 B du CGI"
const CIBS = "TVA non applicable, art. L. 233-3 du CIBS"

describe("mention de franchise en base de TVA", () => {
  it("suit la date d'émission de la pièce", () => {
    expect(vatFranchiseMention("2026-12-31")).toBe(CGI)
    expect(vatFranchiseMention("2026-12-31T00:00:00.000Z")).toBe(CGI)
    expect(vatFranchiseMention("2027-01-01")).toBe(CIBS)
    expect(vatFranchiseMention("2027-01-01T00:00:00.000Z")).toBe(CIBS)
  })

  it("lit un objet Date en jour local (1er janvier à minuit à Paris = 31 décembre en UTC)", () => {
    expect(vatFranchiseMention(new Date(2026, 11, 31, 23, 59))).toBe(CGI)
    expect(vatFranchiseMention(new Date(2027, 0, 1))).toBe(CIBS)
  })

  it("accepte un champ date vide", () => {
    expect([CGI, CIBS]).toContain(vatFranchiseMention(""))
  })
})
