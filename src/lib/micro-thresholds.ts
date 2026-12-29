// Plafonds de chiffre d'affaires de la micro-entreprise et seuils de franchise
// en base de TVA, par période de validité.
// Source : economie.gouv.fr, « Micro-entreprise : que se passe-t-il quand le
// seuil de chiffre d'affaires est dépassé ? » (vérifié le 15/12/2026).
// Les plafonds micro sont revalorisés tous les 3 ans : ajouter une entrée pour 2029
// dans src/shared/fiscal-rules.json.

import rules from "../shared/fiscal-rules.json"

export type ActivityKind = "SERVICES" | "SALES"

export type Thresholds = {
  /** Plafond de CA du régime micro-entreprise */
  plafond: number
  /** Seuil de franchise en base de TVA */
  tva: number
  /** Seuil majoré de franchise en base de TVA (TVA due dès son dépassement) */
  tvaMajore: number
}

type Period = { from: number; to: number; values: Record<ActivityKind, Thresholds> }

// Valeurs dans src/shared/fiscal-rules.json (partagé avec Rust).
const PERIODS: Period[] = rules.microThresholds.map(({ from, to, SERVICES, SALES }) => ({
  from,
  to,
  values: { SERVICES, SALES },
}))

/** Prestations de services BIC et professions libérales BNC partagent les mêmes seuils. */
export function activityKind(activityType: string): ActivityKind {
  return activityType === "SALES" ? "SALES" : "SERVICES"
}

export function activityLabel(activityType: string): string {
  switch (activityType) {
    case "SALES":
      return "Vente de marchandises (BIC)"
    case "LIBERAL":
      return "Profession libérale (BNC)"
    case "LIBERAL_CIPAV":
      return "Profession libérale réglementée (Cipav)"
    default:
      return "Prestations de services (BIC)"
  }
}

/**
 * Seuils applicables à l'année donnée. `exact` vaut false quand l'année sort des
 * périodes connues : on retombe alors sur la période la plus proche.
 */
export function thresholdsFor(
  year: number,
  activityType: string
): { values: Thresholds; exact: boolean } {
  const kind = activityKind(activityType)
  const hit = PERIODS.find((p) => year >= p.from && year <= p.to)
  if (hit) return { values: hit.values[kind], exact: true }
  const sorted = [...PERIODS].sort((a, b) => a.from - b.from)
  const fallback = year > sorted[sorted.length - 1].to ? sorted[sorted.length - 1] : sorted[0]
  return { values: fallback.values[kind], exact: false }
}

const DAY = 86_400_000

export type RevenueEntry = { activityDate: string; amount: string }

/** Date d'encaissement à laquelle le cumul (entrées triées par date) a franchi `limit`, ou null. */
export function crossingDate(entries: RevenueEntry[], limit: number): Date | null {
  let cumul = 0
  for (const e of entries) {
    cumul += parseFloat(e.amount)
    if (cumul > limit) return new Date(e.activityDate)
  }
  return null
}

/**
 * Projection linéaire du CA de `year` au rythme constaté à la date `today` :
 * année en cours = rythme journalier × nombre de jours ; année passée = CA réel.
 */
export function projectYear(year: number, total: number, today: Date) {
  const start = new Date(year, 0, 1)
  const end = new Date(year + 1, 0, 1)
  const daysInYear = Math.round((end.getTime() - start.getTime()) / DAY)
  const isCurrentYear = today.getFullYear() === year
  const isPastYear = today.getFullYear() > year
  const elapsedDays = isCurrentYear
    ? Math.floor((today.getTime() - start.getTime()) / DAY) + 1
    : isPastYear
      ? daysInYear
      : 0
  const dailyPace = elapsedDays > 0 ? total / elapsedDays : 0
  const projection = isCurrentYear ? dailyPace * daysInYear : total
  return {
    daysInYear,
    elapsedDays,
    isCurrentYear,
    isPastYear,
    dailyPace,
    projection,
    /** Moins de 60 jours écoulés : projection trop incertaine pour alerter. */
    projectionReliable: !isCurrentYear || elapsedDays >= 60,
    /** Date estimée à laquelle `limit` sera franchi au rythme actuel (année en cours). */
    estimatedCrossing(limit: number): Date | null {
      if (!isCurrentYear || dailyPace <= 0 || total > limit) return null
      const day = Math.ceil(limit / dailyPace)
      return day < daysInYear ? new Date(start.getTime() + (day - 1) * DAY) : null
    },
  }
}

export type ThresholdLevel = "ok" | "warn" | "danger"

/** Danger : plafond micro dépassé en projection ou seuil majoré de TVA franchi ; alerte : seuil de TVA en projection. */
export function thresholdLevel(t: Thresholds, total: number, projection: number): ThresholdLevel {
  return projection > t.plafond || total > t.tvaMajore ? "danger" : projection > t.tva ? "warn" : "ok"
}
