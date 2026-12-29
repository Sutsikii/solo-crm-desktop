import { describe, expect, it } from "vitest"
import {
  formatNumber,
  isProvisional,
  nextDefinitiveNumber,
  provisionalNumber,
  sequenceIn,
  seriesPrefix,
} from "./invoice-numbering"

const inv = (number: string, issuedAt: string, type = "STANDARD") => ({ number, issuedAt, type })

describe("formats", () => {
  it("numéro provisoire dérivé de l'identifiant", () => {
    expect(provisionalNumber("cabc123xyz9999")).toBe("BROUILLON-ABC123XY")
    expect(isProvisional("BROUILLON-ABC")).toBe(true)
    expect(isProvisional("FAC-2026-0001")).toBe(false)
  })

  it("séries annuelles", () => {
    expect(seriesPrefix("STANDARD", 2026)).toBe("FAC-2026-")
    expect(seriesPrefix("DEPOSIT", 2026)).toBe("FAC-2026-")
    expect(seriesPrefix("CREDIT_NOTE", 2027)).toBe("AV-2027-")
    expect(formatNumber("FAC-2026-", 7)).toBe("FAC-2026-0007")
    expect(sequenceIn("FAC-2026-0012", "FAC-2026-")).toBe(12)
    expect(sequenceIn("FAC-ACME-001", "FAC-2026-")).toBeNull()
    expect(sequenceIn("FAC-2026-12a", "FAC-2026-")).toBeNull()
  })
})

describe("nextDefinitiveNumber", () => {
  it("première facture de l'année", () => {
    expect(nextDefinitiveNumber("STANDARD", "2026-03-01T00:00:00.000Z", [])).toBe("FAC-2026-0001")
  })

  it("suit la série, tous clients confondus, en ignorant brouillons et anciens numéros", () => {
    const others = [
      inv("FAC-2026-0001", "2026-03-01T00:00:00.000Z"),
      inv("FAC-2026-0002", "2026-03-05T00:00:00.000Z"),
      inv("FAC-ACME-009", "2026-12-31T00:00:00.000Z"),
      inv("BROUILLON-ABCDEFGH", "2026-12-31T00:00:00.000Z"),
    ]
    expect(nextDefinitiveNumber("STANDARD", "2026-03-05", others)).toBe("FAC-2026-0003")
  })

  it("repart à 1 chaque année", () => {
    const others = [inv("FAC-2026-0042", "2026-12-30T00:00:00.000Z")]
    expect(nextDefinitiveNumber("STANDARD", "2027-01-02T00:00:00.000Z", others)).toBe("FAC-2027-0001")
  })

  it("les avoirs ont leur propre série", () => {
    const others = [inv("FAC-2026-0003", "2026-06-01T00:00:00.000Z"), inv("AV-2026-0001", "2026-05-01T00:00:00.000Z", "CREDIT_NOTE")]
    expect(nextDefinitiveNumber("CREDIT_NOTE", "2026-06-02T00:00:00.000Z", others)).toBe("AV-2026-0002")
    expect(nextDefinitiveNumber("STANDARD", "2026-06-02T00:00:00.000Z", others)).toBe("FAC-2026-0004")
  })

  it("refuse une date antérieure à la dernière pièce émise", () => {
    const others = [inv("FAC-2026-0001", "2026-05-10T00:00:00.000Z")]
    expect(() => nextDefinitiveNumber("STANDARD", "2026-05-01T00:00:00.000Z", others)).toThrow(/FAC-2026-0001.*10\/05\/2026/)
    expect(nextDefinitiveNumber("STANDARD", "2026-05-10T00:00:00.000Z", others)).toBe("FAC-2026-0002")
  })
})
