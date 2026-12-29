import { describe, expect, it } from "vitest"
import { cfpRate, cotisationRateAt, ratesOfYear, urssafRatesAt, vlRate, yearRateLabel } from "./urssaf-rates"
import { buildQuarterlyPeriods } from "./fiscal-utils"

describe("taux de cotisations par date", () => {
  it("BNC hors Cipav : un taux par période", () => {
    expect(cotisationRateAt("LIBERAL", "2023-03-15")).toBe(21.1)
    expect(cotisationRateAt("LIBERAL", "2024-06-30")).toBe(21.1)
    expect(cotisationRateAt("LIBERAL", "2024-07-01")).toBe(23.1)
    expect(cotisationRateAt("LIBERAL", "2025-12-31")).toBe(24.6)
    expect(cotisationRateAt("LIBERAL", "2026-01-01")).toBe(25.6)
  })

  it("autres activités", () => {
    expect(cotisationRateAt("SERVICES", "2026-05-01")).toBe(21.2)
    expect(cotisationRateAt("SALES", "2026-05-01")).toBe(12.3)
    expect(cotisationRateAt("LIBERAL_CIPAV", "2024-01-10")).toBe(21.2)
    expect(cotisationRateAt("LIBERAL_CIPAV", "2026-05-01")).toBe(23.2)
    expect(cotisationRateAt(undefined, "2026-05-01")).toBe(21.2)
  })

  it("changement en cours d'année", () => {
    expect(ratesOfYear("LIBERAL", 2024)).toEqual([
      { from: "2024-01-01", rate: 21.1 },
      { from: "2024-07-01", rate: 23.1 },
    ])
    expect(yearRateLabel("LIBERAL", 2026)).toBe("25,6 %")
    expect(yearRateLabel("LIBERAL", 2024)).toMatch(/^21,1 % puis 23,1 % dès le 1 juil/)
  })

  it("chaque encaissement à son taux dans les périodes", () => {
    const entries = [
      { activityDate: "2024-03-10T10:00:00.000Z", amount: "700" },
      { activityDate: "2024-07-16", amount: "350" },
    ]
    const q = buildQuarterlyPeriods(2024, entries, (d) => urssafRatesAt({ activityType: "LIBERAL" }, d))
    expect(q[0].cotisations).toBe(148) // 147,70 arrondi
    expect(q[0].cfp).toBe(1) // 0,2 % de 700 = 1,40
    expect(q[0].rates).toEqual([21.1])
    expect(q[2].cotisations).toBe(81) // 80,85
    expect(q[2].rates).toEqual([23.1])
  })
})

describe("historique depuis 2009", () => {
  it("taux des années passées", () => {
    expect(cotisationRateAt("SERVICES", "2009-06-01")).toBe(21.3)
    expect(cotisationRateAt("SERVICES", "2016-05-01")).toBe(23.1)
    expect(cotisationRateAt("SERVICES", "2017-03-31")).toBe(23.1)
    expect(cotisationRateAt("SERVICES", "2017-04-01")).toBe(22.7)
    expect(cotisationRateAt("SERVICES", "2020-01-01")).toBe(22)
    expect(cotisationRateAt("SALES", "2014-01-01")).toBe(14.1)
    expect(cotisationRateAt("LIBERAL", "2016-05-01")).toBe(22.9)
    expect(cotisationRateAt("LIBERAL_CIPAV", "2021-07-01")).toBe(22.2)
    expect(cotisationRateAt("LIBERAL", "2021-07-01")).toBe(22)
  })
})

describe("CFP et versement libératoire", () => {
  it("taux selon l'activité", () => {
    expect(cfpRate({ activityType: "SERVICES" })).toBe(0.1)
    expect(cfpRate({ activityType: "SERVICES", artisan: true })).toBe(0.3)
    expect(cfpRate({ activityType: "LIBERAL" })).toBe(0.2)
    expect(cfpRate({ activityType: "SERVICES" }, "2010-05-01")).toBe(0)
    expect(vlRate({ activityType: "SERVICES" })).toBe(0)
    expect(vlRate({ activityType: "SERVICES", versementLiberatoire: true })).toBe(1.7)
    expect(vlRate({ activityType: "SALES", versementLiberatoire: true })).toBe(1)
    expect(vlRate({ activityType: "LIBERAL_CIPAV", versementLiberatoire: true })).toBe(2.2)
  })

  it("déclaration du T3 2026, arrondie comme l'Urssaf : 150 € en BIC services avec versement libératoire = 35 €", () => {
    const profile = { activityType: "SERVICES", versementLiberatoire: true }
    const q = buildQuarterlyPeriods(2026, [{ activityDate: "2026-08-12", amount: "150" }], (d) => urssafRatesAt(profile, d))
    expect(q[2]).toMatchObject({ brut: 150, cotisations: 32, cfp: 0, vl: 3, urssaf: 35 })
  })
})
