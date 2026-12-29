import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { easterSunday, frenchHolidays, postponeDeadline, urssafDeadline } from "./urssaf-deadlines"
import { trackPeriods, type UrssafSettings } from "./urssaf-declarations"
import { buildUrssafEvents } from "./urssaf-events"

describe("échéances URSSAF", () => {
  it("Pâques et jours fériés", () => {
    expect(easterSunday(2026)).toEqual(new Date(2026, 3, 5))
    expect(easterSunday(2027)).toEqual(new Date(2027, 2, 28))
    const h = frenchHolidays(2026)
    expect(h.has("2026-04-06")).toBe(true) // lundi de Pâques
    expect(h.has("2026-05-14")).toBe(true) // Ascension
    expect(h.has("2026-05-25")).toBe(true) // lundi de Pentecôte
    expect(h.has("2026-07-14")).toBe(true)
    expect(h.size).toBe(11)
  })

  it("fin du mois suivant, en semaine : pas de report", () => {
    expect(urssafDeadline(2026, 2)).toEqual(new Date(2026, 3, 30)) // T1 / mars → jeudi 30/04
    expect(urssafDeadline(2026, 5)).toEqual(new Date(2026, 6, 31)) // vendredi 31/07
  })

  it("week-end : report au lundi", () => {
    expect(urssafDeadline(2026, 0)).toEqual(new Date(2026, 2, 2)) // samedi 28/02 → lundi 02/03
    expect(urssafDeadline(2026, 11)).toEqual(new Date(2027, 1, 1)) // dimanche 31/01/2027 → lundi 01/02
  })

  it("week-end puis jour férié : report au jour ouvré suivant", () => {
    // Dimanche 31/05/2020, lundi 01/06/2020 = Pentecôte → mardi 02/06.
    expect(urssafDeadline(2020, 3)).toEqual(new Date(2020, 5, 2))
  })

  it("exception Urssaf : 31/10/2026 maintenu un samedi", () => {
    expect(urssafDeadline(2026, 8)).toEqual(new Date(2026, 9, 31))
    expect(postponeDeadline(new Date(2026, 9, 31))).toEqual(new Date(2026, 9, 31))
  })
})

describe("événements du calendrier", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 1, 20)) // janvier à déclarer, février en cours
  })
  afterEach(() => vi.useRealTimers())

  const entries = [
    { activityDate: "2026-01-15T00:00:00.000Z", amount: "1000" },
    { activityDate: "2026-02-10T00:00:00.000Z", amount: "500" },
  ]
  const events = (settings: UrssafSettings) => buildUrssafEvents(settings, trackPeriods(settings, 2026, entries, []))

  it("mensuel : 12 échéances avec CA et cotisations", () => {
    const ev = events({ declarationFrequency: "MONTHLY", activityType: "SERVICES" })
    expect(ev).toHaveLength(12)
    expect(ev[0]).toMatchObject({
      id: "urssaf-2026-m1",
      type: "urssaf",
      title: "URSSAF · CA de janvier 2026",
      date: "2026-03-02",
      href: "/dashboard/administratif/fiscal?year=2026",
    })
    expect(ev[0].subtitle).toMatch(/^À déclarer : 1\s000,00\s€ · à payer ≈ 213,00\s€ \(cotisations 21,2 % et CFP\)$/)
    expect(ev[11].date).toBe("2027-02-01")
  })

  it("trimestriel : 4 échéances", () => {
    const ev = events({ declarationFrequency: "QUARTERLY", activityType: "SALES" })
    expect(ev.map((e) => e.date)).toEqual(["2026-04-30", "2026-07-31", "2026-10-31", "2027-02-01"])
    expect(ev[0].title).toBe("URSSAF · CA du T1 2026")
    expect(ev[0].subtitle).toContain("1 500,00")
  })
})
