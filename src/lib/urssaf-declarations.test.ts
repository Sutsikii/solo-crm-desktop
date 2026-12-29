import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { pendingDeclarations, trackedYears, trackPeriods, type UrssafDeclaration } from "./urssaf-declarations"
import { buildUrssafEvents } from "./urssaf-events"

const settings = { declarationFrequency: "QUARTERLY" as const, activityType: "SERVICES", versementLiberatoire: true }
const entries = [
  { activityDate: "2026-08-12T00:00:00.000Z", amount: "150.4" },
  { activityDate: "2026-11-03T00:00:00.000Z", amount: "1000" },
]
const declaration = (over: Partial<UrssafDeclaration>): UrssafDeclaration => ({
  id: "d", frequency: "QUARTERLY", year: 2026, period: 4, declaredAt: "2027-01-05", revenue: 1000, amount: 230, ...over,
})
const statuses = (list: UrssafDeclaration[] = []) => trackPeriods(settings, 2026, entries, list).map((p) => p.status)

describe("suivi des déclarations URSSAF", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2027, 0, 10, 9))
  })
  afterEach(() => vi.useRealTimers())

  it("échéances d'avant le suivi : « passé », jamais « en retard »", () => {
    expect(statuses()).toEqual(["PAST", "PAST", "PAST", "TO_DECLARE"])
  })

  it("en retard le lendemain de l'échéance, pas le jour même", () => {
    vi.setSystemTime(new Date(2027, 1, 1, 18)) // 31/01 dimanche → lundi 01/02
    expect(statuses()[3]).toBe("TO_DECLARE")
    vi.setSystemTime(new Date(2027, 1, 2, 0, 1))
    expect(statuses()[3]).toBe("LATE")
  })

  it("une déclaration notée sort l'échéance de la liste à faire", () => {
    expect(pendingDeclarations(trackPeriods(settings, 2026, entries, [])).map((p) => p.shortLabel)).toEqual(["T4 2026"])
    expect(pendingDeclarations(trackPeriods(settings, 2026, entries, [declaration({})]))).toEqual([])
  })

  it("ne confond ni les années, ni avril et le T4", () => {
    expect(statuses([declaration({ year: 2025 }), declaration({ frequency: "MONTHLY" })])[3]).toBe("TO_DECLARE")
  })

  it("signale un CA modifié depuis, pas un simple arrondi à l'euro", () => {
    const changed = (list: UrssafDeclaration[]) => trackPeriods(settings, 2026, entries, list).map((p) => p.revenueChanged)
    expect(changed([declaration({ period: 3, revenue: 150 })])).toEqual([false, false, false, false])
    expect(changed([declaration({ revenue: 400 })])[3]).toBe(true)
  })

  it("en janvier, l'année précédente est suivie même sans encaissement", () => {
    expect(trackedYears([2027], 2027)).toEqual([2027, 2026])
    expect(trackedYears([2026], 2026)).toEqual([2026])
  })

  it("le calendrier dit si c'est déclaré", () => {
    const events = (list: UrssafDeclaration[]) => buildUrssafEvents(settings, trackPeriods(settings, 2026, entries, list))
    expect(events([])[3]).toMatchObject({ id: "urssaf-2026-t4", title: "URSSAF · CA du T4 2026", date: "2027-02-01" })
    expect(events([])[3].subtitle).toMatch(/^À déclarer/)
    expect(events([declaration({})])[3].subtitle).toMatch(/^Déclarée le 05\/01\/2027/)
  })
})
