import { describe, expect, it } from "vitest"
import { addMonths, detectPeriod, planInvoiceDuplicate, shiftMonthsInText } from "./invoice-duplicate"
import { dayKey } from "./quote-terms"

describe("duplication mensuelle", () => {
  it("addMonths change d'année", () => {
    expect(addMonths({ month: 12, year: 2026 }, 1)).toEqual({ month: 1, year: 2027 })
    expect(addMonths({ month: 1, year: 2026 }, -1)).toEqual({ month: 12, year: 2025 })
  })

  it("détecte la période dans le titre, puis les libellés, sinon la date d'émission", () => {
    const issued = new Date(2026, 10, 5)
    expect(detectPeriod(["Maintenance octobre 2026"], issued)).toEqual({ month: 10, year: 2026 })
    expect(detectPeriod([null, "Forfait 09/2026"], issued)).toEqual({ month: 9, year: 2026 })
    expect(detectPeriod(["Maintenance"], issued)).toEqual({ month: 11, year: 2026 })
    // Mois sans année : l'année la plus proche de l'émission.
    expect(detectPeriod(["Maintenance décembre"], new Date(2027, 0, 5))).toEqual({ month: 12, year: 2026 })
  })

  it("décale les mois cités et corrige l'élision", () => {
    expect(shiftMonthsInText("Maintenance d'octobre 2026", 1)).toBe("Maintenance de novembre 2026")
    expect(shiftMonthsInText("Mois de mars", 1)).toBe("Mois d'avril")
    expect(shiftMonthsInText("Forfait 12/2026", 1)).toBe("Forfait 01/2027")
    expect(shiftMonthsInText("DÉCEMBRE 2026", 1)).toBe("JANVIER 2027")
    expect(shiftMonthsInText("le 15/10/2026", 1)).toBe("le 15/10/2026")
  })

  it("plan : même délai de paiement, émise aujourd'hui", () => {
    const today = new Date(2026, 11, 1)
    const plan = planInvoiceDuplicate(
      {
        title: "Maintenance novembre 2026",
        issuedAt: new Date(2026, 10, 1),
        dueDate: new Date(2026, 11, 1),
        lines: [{ label: "Support novembre" }],
      },
      { month: 12, year: 2026 },
      today
    )
    expect(plan.title).toBe("Maintenance décembre 2026")
    expect(plan.labels).toEqual(["Support décembre"])
    expect(plan.issuedAt).toBe(today)
    expect(plan.dueOffsetDays).toBe(30)
    expect(plan.dueDate).toEqual(new Date(2026, 11, 31))
  })

  it("plan juste après minuit : échéance au bon jour malgré le changement d'heure", () => {
    const plan = planInvoiceDuplicate(
      { title: null, issuedAt: new Date(2026, 8, 1), dueDate: new Date(2026, 9, 1), lines: [] },
      { month: 10, year: 2026 },
      new Date(2026, 9, 10, 0, 30)
    )
    expect(dayKey(plan.issuedAt)).toBe("2026-10-10")
    expect(dayKey(plan.dueDate!)).toBe("2026-11-09")
  })
})
