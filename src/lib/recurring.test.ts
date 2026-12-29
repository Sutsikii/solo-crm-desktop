import { describe, expect, it } from "vitest"
import { addDays, addMonthsToDay, daysBetween, firstDateAfter, textFor, upcomingDates } from "./recurring"

describe("factures récurrentes", () => {
  it("garde le jour voulu malgré les mois courts", () => {
    expect(upcomingDates("2027-01-31", "MONTHLY", 4)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"])
    // Série du 31 dont la prochaine échéance est le 28 février.
    expect(upcomingDates("2027-02-28", "MONTHLY", 2, null, 31)).toEqual(["2027-02-28", "2027-03-31"])
    expect(upcomingDates("2027-11-30", "QUARTERLY", 2)).toEqual(["2027-11-30", "2028-02-29"])
    expect(addMonthsToDay("2028-02-29", 12)).toBe("2029-02-28")
  })

  it("s'arrête à la date de fin, incluse", () => {
    expect(upcomingDates("2027-01-15", "MONTHLY", 5, "2027-03-15")).toEqual(["2027-01-15", "2027-02-15", "2027-03-15"])
  })

  it("décale les mois cités de l'écart avec l'échéance", () => {
    expect(textFor("Maintenance janvier 2027", "2027-01-01T00:00:00.000Z", "2027-01-01")).toBe("Maintenance janvier 2027")
    expect(textFor("Maintenance janvier 2027", "2027-01-31", "2027-02-28")).toBe("Maintenance février 2027")
    // Facturation à terme échu : le mois cité précède l'échéance et le reste.
    expect(textFor("Forfait de décembre 2026", "2027-01-05", "2027-05-05")).toBe("Forfait d'avril 2027")
    expect(textFor("Hébergement 01/2027", "2027-01-01", "2028-01-01")).toBe("Hébergement 01/2028")
    expect(textFor("Hébergement", "2027-01-01", "2028-01-01")).toBe("Hébergement")
  })

  it("place la première échéance après la facture d'origine, jamais dans le passé", () => {
    expect(firstDateAfter("2026-12-05", "MONTHLY", "2026-12-21")).toBe("2027-01-05")
    expect(firstDateAfter("2026-08-31", "MONTHLY", "2026-12-21")).toBe("2026-12-31")
    expect(firstDateAfter("2026-11-21", "MONTHLY", "2026-12-21")).toBe("2026-12-21")
    expect(firstDateAfter("2025-03-10", "ANNUAL", "2026-12-21")).toBe("2027-03-10")
  })

  it("calcule en jours civils locaux", () => {
    expect(addDays("2027-03-27", 2)).toBe("2027-03-29")
    expect(daysBetween("2027-03-27", "2027-04-26T00:00:00.000Z")).toBe(30)
  })
})
