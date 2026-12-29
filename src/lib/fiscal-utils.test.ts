import { describe, expect, it, vi } from "vitest"
import { buildMonthlyPeriods, buildQuarterlyPeriods, formatQuoteNumber, lastDayOfMonth, quarterOf } from "./fiscal-utils"

const entries = [
  { activityDate: "2026-01-15T00:00:00.000Z", amount: "1000" },
  { activityDate: "2026-02-28T12:00:00.000Z", amount: "500.50" },
  { activityDate: "2026-04-01T00:00:00.000Z", amount: "2000" },
  { activityDate: "2026-12-31T10:00:00.000Z", amount: "300" },
  { activityDate: "2025-12-31T10:00:00.000Z", amount: "9999" },
]

describe("déclarations URSSAF", () => {
  it("dernier jour du mois", () => {
    expect(lastDayOfMonth(2026, 1).getDate()).toBe(28)
    expect(lastDayOfMonth(2028, 1).getDate()).toBe(29)
    expect(lastDayOfMonth(2026, 11).getDate()).toBe(31)
  })

  it("périodes mensuelles : CA brut, cotisations, échéance fin du mois suivant (reportée le week-end)", () => {
    const months = buildMonthlyPeriods(2026, entries, () => ({ cotisations: 21.2, cfp: 0, vl: 0 }))
    expect(months).toHaveLength(12)
    expect(months[0].brut).toBe(1000)
    expect(months[0].urssaf).toBeCloseTo(212)
    expect(months[1].brut).toBeCloseTo(500.5)
    expect(months[0].deadline).toEqual(new Date(2026, 2, 2)) // samedi 28/02 → lundi 02/03
    expect(months[1].deadline).toEqual(new Date(2026, 2, 31))
    expect(months[11].deadline).toEqual(new Date(2027, 1, 1)) // dimanche 31/01 → lundi 01/02
    expect(months[0].label).toBe("janvier 2026")
    // Encaissement saisi au dernier jour du mois (stocké à minuit UTC) : compté dans son mois.
    const lastDay = buildMonthlyPeriods(2026, [{ activityDate: "2026-01-31T00:00:00.000Z", amount: "100" }], () => ({ cotisations: 20, cfp: 0, vl: 0 }))
    expect(lastDay[0].brut).toBe(100)
    // Une autre année n'est pas comptée.
    expect(months[11].brut).toBe(300)
  })

  it("périodes trimestrielles : échéances 30/04, 31/07, 31/10, 31/01 (reportées si besoin)", () => {
    const quarters = buildQuarterlyPeriods(2026, entries, () => ({ cotisations: 21.2, cfp: 0, vl: 0 }))
    expect(quarters.map((q) => q.brut)).toEqual([1500.5, 2000, 0, 300])
    expect(quarters.map((q) => q.deadline)).toEqual([
      new Date(2026, 3, 30),
      new Date(2026, 6, 31),
      new Date(2026, 9, 31), // samedi, maintenu par l'Urssaf
      new Date(2027, 1, 1),
    ])
  })

  it("trimestre d'une date", () => {
    expect(quarterOf("2026-03-31T10:00:00.000Z")).toBe(0)
    expect(quarterOf("2026-04-01T10:00:00.000Z")).toBe(1)
    expect(quarterOf("2026-12-31T10:00:00.000Z")).toBe(3)
  })

  it("numéro de devis", () => {
    expect(formatQuoteNumber(2026, 7)).toBe("DEV-2026-007")
  })
})

describe("période en cours", () => {
  it("le dernier jour du mois appartient encore au mois", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 0, 31, 18))
    const [jan] = buildMonthlyPeriods(2026, [], () => ({ cotisations: 20, cfp: 0, vl: 0 }))
    expect(jan.isCurrent).toBe(true)
    expect(jan.isPeriodPast).toBe(false)
    vi.useRealTimers()
  })

  it("le jour de l'échéance, la déclaration n'est pas encore passée", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 2, 31, 18))
    const [, feb] = buildMonthlyPeriods(2026, [], () => ({ cotisations: 20, cfp: 0, vl: 0 }))
    expect(feb.isDeadlinePast).toBe(false)
    vi.setSystemTime(new Date(2026, 3, 1, 8))
    expect(buildMonthlyPeriods(2026, [], () => ({ cotisations: 20, cfp: 0, vl: 0 }))[1].isDeadlinePast).toBe(true)
    vi.useRealTimers()
  })
})
