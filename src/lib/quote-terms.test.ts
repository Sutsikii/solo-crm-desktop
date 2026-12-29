import { describe, expect, it } from "vitest"
import {
  dayKey,
  daysLeft,
  defaultValidUntil,
  depositAmount,
  isQuoteLocked,
  nextQuoteReminderLevel,
  validityLabel,
} from "./quote-terms"

const today = new Date(2026, 11, 16, 15, 30) // 16 décembre 2026, heure de Paris

describe("validité des devis", () => {
  it("validité par défaut à partir de la date d'émission", () => {
    expect(defaultValidUntil("2026-12-16", 30)).toBe("2027-01-15")
    expect(defaultValidUntil("2026-12-01T00:00:00.000Z", 30)).toBe("2026-12-31")
    expect(defaultValidUntil("2026-02-15", 15)).toBe("2026-03-02")
  })

  it("jours restants, valable jusqu'au jour inclus", () => {
    expect(dayKey(today)).toBe("2026-12-16")
    expect(daysLeft("2026-12-16T00:00:00.000Z", today)).toBe(0)
    expect(daysLeft("2026-12-17", today)).toBe(1)
    expect(daysLeft("2026-12-10", today)).toBe(-6)
    expect(daysLeft("2027-01-15", today)).toBe(30)
  })

  it("libellé d'échéance", () => {
    expect(validityLabel(null, today)).toBeNull()
    expect(validityLabel("2026-12-16", today)).toBe("Expire ce soir")
    expect(validityLabel("2026-12-17", today)).toBe("Expire demain")
    expect(validityLabel("2026-12-26", today)).toBe("Expire dans 10 j")
    expect(validityLabel("2026-12-14", today)).toBe("Expiré depuis 2 j")
  })
})

describe("relances et acomptes", () => {
  it("niveau de relance : suivi puis dernière relance", () => {
    expect(nextQuoteReminderLevel(0)).toBe(1)
    expect(nextQuoteReminderLevel(1)).toBe(2)
    expect(nextQuoteReminderLevel(5)).toBe(2)
  })

  it("montant d'acompte arrondi au centime", () => {
    expect(depositAmount(3250, 30)).toBe(975)
    expect(depositAmount(1000, 33.33)).toBe(333.3)
    expect(depositAmount(99.99, 50)).toBe(50)
  })

  it("seul un brouillon est modifiable librement", () => {
    expect(isQuoteLocked("DRAFT")).toBe(false)
    for (const s of ["SENT", "ACCEPTED", "REJECTED", "EXPIRED"]) expect(isQuoteLocked(s)).toBe(true)
  })
})
