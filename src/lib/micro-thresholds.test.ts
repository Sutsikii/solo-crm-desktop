import { describe, expect, it } from "vitest"
import { activityKind, activityLabel, crossingDate, projectYear, thresholdLevel, thresholdsFor } from "./micro-thresholds"

describe("thresholdsFor", () => {
  it("seuils 2026-2028", () => {
    expect(thresholdsFor(2026, "SERVICES")).toEqual({
      values: { plafond: 83_600, tva: 37_500, tvaMajore: 41_250 },
      exact: true,
    })
    expect(thresholdsFor(2028, "SALES").values.plafond).toBe(203_100)
  })

  it("profession libérale = seuils des services", () => {
    expect(thresholdsFor(2026, "LIBERAL")).toEqual(thresholdsFor(2026, "SERVICES"))
    expect(activityKind("LIBERAL")).toBe("SERVICES")
    expect(activityLabel("LIBERAL")).toBe("Profession libérale (BNC)")
  })

  it("années connues plus anciennes", () => {
    expect(thresholdsFor(2025, "SERVICES").values).toEqual({ plafond: 77_700, tva: 37_500, tvaMajore: 41_250 })
    expect(thresholdsFor(2024, "SALES").values.tva).toBe(91_900)
  })

  it("hors périodes connues : période la plus proche, signalée comme approximative", () => {
    expect(thresholdsFor(2030, "SERVICES")).toEqual({ values: thresholdsFor(2028, "SERVICES").values, exact: false })
    expect(thresholdsFor(2020, "SERVICES")).toEqual({ values: thresholdsFor(2023, "SERVICES").values, exact: false })
  })
})

describe("crossingDate", () => {
  const entries = [
    { activityDate: "2026-02-01", amount: "20000" },
    { activityDate: "2026-05-01", amount: "17500" },
    { activityDate: "2026-07-01", amount: "0.01" },
  ]
  it("date de l'encaissement qui fait dépasser le seuil (strictement)", () => {
    expect(crossingDate(entries, 37_500)).toEqual(new Date("2026-07-01"))
    expect(crossingDate(entries, 30_000)).toEqual(new Date("2026-05-01"))
    expect(crossingDate(entries, 50_000)).toBeNull()
  })
})

describe("projectYear", () => {
  it("année en cours : projection au rythme journalier", () => {
    // 1er juillet 2026 : 182e jour d'une année de 365 jours.
    const p = projectYear(2026, 18_200, new Date(2026, 6, 1, 12))
    expect(p.isCurrentYear).toBe(true)
    expect(p.elapsedDays).toBe(182)
    expect(p.dailyPace).toBeCloseTo(100)
    expect(p.projection).toBeCloseTo(36_500)
    expect(p.projectionReliable).toBe(true)
    // 37 500 € atteints le 375e jour : pas dans l'année.
    expect(p.estimatedCrossing(37_500)).toBeNull()
    // 30 000 € le 300e jour, soit le 27 octobre.
    expect(p.estimatedCrossing(30_000)).toEqual(new Date(2026, 9, 27))
    // Déjà franchi : pas d'estimation.
    expect(p.estimatedCrossing(10_000)).toBeNull()
  })

  it("début d'année : projection peu fiable", () => {
    expect(projectYear(2026, 5_000, new Date(2026, 0, 20)).projectionReliable).toBe(false)
  })

  it("année passée : le total réel", () => {
    const p = projectYear(2025, 50_000, new Date(2026, 6, 1))
    expect(p.isPastYear).toBe(true)
    expect(p.projection).toBe(50_000)
    expect(p.estimatedCrossing(60_000)).toBeNull()
  })

  it("année bissextile", () => {
    expect(projectYear(2028, 0, new Date(2028, 5, 1)).daysInYear).toBe(366)
  })
})

describe("thresholdLevel", () => {
  const t = thresholdsFor(2026, "SERVICES").values
  it("ok, alerte TVA, danger", () => {
    expect(thresholdLevel(t, 10_000, 30_000)).toBe("ok")
    expect(thresholdLevel(t, 20_000, 40_000)).toBe("warn")
    expect(thresholdLevel(t, 20_000, 90_000)).toBe("danger")
    expect(thresholdLevel(t, 41_251, 41_251)).toBe("danger")
  })
})
