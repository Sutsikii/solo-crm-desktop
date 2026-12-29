import { describe, expect, it } from "vitest"
import { countryName, foreignCountry, showsVatOnDebits, vatBreakdown, vatMentionText, vatTotals, vatTreatmentOf } from "./vat"

describe("montants", () => {
  const lines = (sign: number) => [
    { unitPrice: 10.25 * sign, quantity: 1, vatRate: 10 },
    { unitPrice: String(100 * sign), quantity: "2", vatRate: 20 },
    { unitPrice: 33.33 * sign, quantity: 1, vatRate: 5.5 },
  ]

  // Mêmes valeurs que le test Rust amounts_round_per_rate_and_mirror_on_credit_notes.
  it("arrondit la TVA par taux, comme le backend", () => {
    expect(vatBreakdown(lines(1))).toEqual([
      { rate: 20, base: 200, vat: 40 },
      { rate: 10, base: 10.25, vat: 1.03 },
      { rate: 5.5, base: 33.33, vat: 1.83 },
    ])
    expect(vatTotals(lines(1))).toMatchObject({ ht: 243.58, vat: 42.86, ttc: 286.44 })
  })

  it("un avoir annule exactement sa facture", () => {
    expect(vatTotals(lines(-1))).toMatchObject({ ht: -243.58, vat: -42.86, ttc: -286.44 })
  })

  it("sans taux, le TTC est égal au HT", () => {
    expect(vatTotals([{ unitPrice: 450, quantity: 0.5 }])).toMatchObject({ ht: 225, vat: 0, ttc: 225 })
    expect(vatTotals([])).toMatchObject({ ht: 0, vat: 0, ttc: 0 })
  })
})

describe("mentions", () => {
  it("régime d'un document antérieur", () => {
    expect(vatTreatmentOf({ vatMention: true })).toBe("FRANCHISE")
    expect(vatTreatmentOf({ vatMention: false })).toBeNull()
    expect(vatTreatmentOf({ vatMention: false, vatTreatment: "EXPORT" })).toBe("EXPORT")
  })

  it("suit la date d'émission", () => {
    expect(vatMentionText("FRANCHISE", "2026-12-31")).toBe("TVA non applicable, art. 293 B du CGI")
    expect(vatMentionText("REVERSE_CHARGE", "2026-12-31")).toContain("Autoliquidation : TVA due par le client, art. 259, 1° du CGI.")
    expect(vatMentionText("REVERSE_CHARGE", "2027-01-01")).toContain("art. L. 211-92 du CIBS (ex-art. 259, 1° du CGI)")
    expect(vatMentionText("INTRA_EU_GOODS", "2027-01-01")).toContain("art. L. 213-13 du CIBS (ex-art. 262 ter, I du CGI)")
    expect(vatMentionText("EXPORT", "2026-12-31")).toContain("art. 262, I du CGI")
  })

  it("service hors UE : article différent pour un particulier", () => {
    expect(vatMentionText("OUTSIDE_SCOPE", "2026-12-31")).toContain("art. 259, 1° du CGI")
    expect(vatMentionText("OUTSIDE_SCOPE", "2026-12-31", { business: false })).toContain("art. 259 B du CGI")
  })

  it("aucune mention d'exonération avec TVA, ni sur un document antérieur sans mention", () => {
    expect(vatMentionText("DOMESTIC", "2026-12-31")).toBeNull()
    expect(vatMentionText(null, "2026-12-31")).toBeNull()
  })

  it("option pour les débits : services avec TVA seulement", () => {
    expect(showsVatOnDebits("DOMESTIC", true, "SERVICES")).toBe(true)
    expect(showsVatOnDebits("DOMESTIC", true, "GOODS")).toBe(false)
    expect(showsVatOnDebits("FRANCHISE", true, "SERVICES")).toBe(false)
    expect(showsVatOnDebits("DOMESTIC", false, "SERVICES")).toBe(false)
  })
})

it("nom des pays", () => {
  expect(countryName("BE")).toBe("Belgique")
  expect(countryName("??")).toBe("??")
  expect(foreignCountry("FR")).toBeNull()
  expect(foreignCountry(null)).toBeNull()
  expect(foreignCountry("ch")).toBe("Suisse")
})
