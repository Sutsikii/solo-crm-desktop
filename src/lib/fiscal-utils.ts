import { urssafDeadline } from "./urssaf-deadlines"
import type { RateSet } from "./urssaf-rates"

export type EntryForPeriod = {
  activityDate: string
  amount: string
}

export type Period = {
  label: string
  deadline: Date
  brut: number
  /** Cotisations sociales, arrondies à l'euro comme sur la déclaration. */
  cotisations: number
  /** Contribution à la formation professionnelle, arrondie à l'euro. */
  cfp: number
  /** Versement libératoire de l'impôt, arrondi à l'euro (0 sans l'option). */
  vl: number
  /** Total à payer à l'Urssaf pour la période. */
  urssaf: number
  /** Taux de cotisations appliqués aux encaissements de la période (en %), sans doublon. */
  rates: number[]
  isCurrent: boolean
  isPeriodPast: boolean
  isDeadlinePast: boolean
}

export function lastDayOfMonth(year: number, month: number): Date {
  return new Date(year, month + 1, 0)
}

/** 23:59:59.999 du jour donné : une échéance reste ouverte toute la journée. */
export function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999)
}

/** Taux prélevés par l'Urssaf (en %) pour un encaissement, selon sa date. */
export type RateAt = (activityDate: string) => RateSet

/**
 * CA et montants Urssaf d'une période, chaque encaissement à son propre taux.
 * Comme sur la déclaration, chaque montant (cotisations, CFP, versement
 * libératoire) est arrondi à l'euro le plus proche.
 */
export function sumWithRates(
  entries: EntryForPeriod[],
  rateAt: RateAt
): { brut: number; cotisations: number; cfp: number; vl: number; urssaf: number; rates: number[] } {
  let brut = 0
  let cotisations = 0
  let cfp = 0
  let vl = 0
  const rates: number[] = []
  for (const e of entries) {
    const amount = parseFloat(e.amount)
    const r = rateAt(e.activityDate)
    brut += amount
    cotisations += (amount * r.cotisations) / 100
    cfp += (amount * r.cfp) / 100
    vl += (amount * r.vl) / 100
    if (!rates.includes(r.cotisations)) rates.push(r.cotisations)
  }
  cotisations = Math.round(cotisations)
  cfp = Math.round(cfp)
  vl = Math.round(vl)
  return { brut, cotisations, cfp, vl, urssaf: cotisations + cfp + vl, rates }
}

export function frMonthName(month: number): string {
  return new Intl.DateTimeFormat("fr-FR", { month: "long" }).format(new Date(2000, month, 1))
}

export function buildMonthlyPeriods(
  year: number,
  entries: EntryForPeriod[],
  rateAt: RateAt
): Period[] {
  const today = new Date()
  return Array.from({ length: 12 }, (_, m) => {
    const start = new Date(year, m, 1)
    const end = new Date(year, m + 1, 0, 23, 59, 59, 999) // fin du dernier jour
    const deadline = urssafDeadline(year, m)
    // Comparaison par mois (et non `d <= end`, minuit du dernier jour) : un
    // encaissement daté du dernier jour du mois était sinon ignoré.
    const sums = sumWithRates(
      entries.filter((e) => {
        const d = new Date(e.activityDate)
        return d.getFullYear() === year && d.getMonth() === m
      }),
      rateAt
    )
    return {
      label: `${frMonthName(m)} ${year}`,
      deadline,
      ...sums,
      isCurrent: today >= start && today <= end,
      isPeriodPast: end < today,
      isDeadlinePast: endOfDay(deadline) < today,
    }
  })
}

export function buildQuarterlyPeriods(
  year: number,
  entries: EntryForPeriod[],
  rateAt: RateAt
): Period[] {
  const today = new Date()
  const quarters = [
    { label: `T1 ${year} · Jan – Mar`, months: [0, 1, 2], dl: urssafDeadline(year, 2) },
    { label: `T2 ${year} · Avr – Jun`, months: [3, 4, 5], dl: urssafDeadline(year, 5) },
    { label: `T3 ${year} · Jul – Sep`, months: [6, 7, 8], dl: urssafDeadline(year, 8) },
    { label: `T4 ${year} · Oct – Déc`, months: [9, 10, 11], dl: urssafDeadline(year, 11) },
  ]
  return quarters.map((q) => {
    const sums = sumWithRates(
      entries.filter((e) => {
        const d = new Date(e.activityDate)
        return d.getFullYear() === year && q.months.includes(d.getMonth())
      }),
      rateAt
    )
    const periodEnd = new Date(year, q.months[q.months.length - 1] + 1, 0, 23, 59, 59, 999)
    return {
      label: q.label,
      deadline: q.dl,
      ...sums,
      isCurrent: today.getFullYear() === year && q.months.includes(today.getMonth()),
      isPeriodPast: periodEnd < today,
      isDeadlinePast: endOfDay(q.dl) < today,
    }
  })
}

export function formatQuoteNumber(year: number, sequenceNumber: number): string {
  return `DEV-${year}-${String(sequenceNumber).padStart(3, "0")}`
}

/** Trimestre civil (0 = T1 … 3 = T4) d'une date ISO, en heure locale. */
export function quarterOf(isoDate: string): number {
  return Math.floor(new Date(isoDate).getMonth() / 3)
}
