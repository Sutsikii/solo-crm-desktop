// Suivi des déclarations URSSAF : état de chaque période (à déclarer, en
// retard, déclarée…). L'app ne déclare rien : elle retient ce que l'utilisateur
// a marqué comme fait (src-tauri/src/declarations.rs).
import rules from "../shared/fiscal-rules.json"
import { buildMonthlyPeriods, buildQuarterlyPeriods, frMonthName, type EntryForPeriod, type Period } from "./fiscal-utils"
import { urssafRatesAt } from "./urssaf-rates"

export type Frequency = "MONTHLY" | "QUARTERLY"

export type UrssafSettings = {
  declarationFrequency: Frequency
  /** Type d'activité : le taux de cotisations suit la date de chaque encaissement. */
  activityType: string
  versementLiberatoire?: boolean
  artisan?: boolean
}

export type UrssafDeclaration = {
  id: string
  frequency: Frequency
  year: number
  /** Mois (1-12) ou trimestre (1-4). */
  period: number
  /** AAAA-MM-JJ */
  declaredAt: string
  /** Chiffre d'affaires déclaré. */
  revenue: number
  /** Total payé à l'Urssaf. */
  amount: number
}

/**
 * - PAST : échéance antérieure au suivi et non marquée. On ne sait pas si elle a
 *   été déclarée : ni « en retard », ni rappel.
 */
export type DeclarationStatus = "DECLARED" | "CURRENT" | "UPCOMING" | "TO_DECLARE" | "LATE" | "PAST"

export type TrackedPeriod = Period & {
  frequency: Frequency
  year: number
  /** Mois (1-12) ou trimestre (1-4). */
  period: number
  /** « T4 2026 », « décembre 2026 » */
  shortLabel: string
  status: DeclarationStatus
  declaration: UrssafDeclaration | null
  /** Le chiffre d'affaires de la période a changé depuis la déclaration. */
  revenueChanged: boolean
}

/** Première échéance suivie (src/shared/fiscal-rules.json, partagé avec Rust). */
const [ty, tm, td] = rules.urssafTrackedFrom.split("-").map(Number)
const TRACKED_FROM = new Date(ty, tm - 1, td)

/** Montant à saisir sur le site de l'Urssaf : euros entiers, jamais négatif. */
export function declarableRevenue(brut: number): number {
  return Math.max(0, Math.round(brut))
}

function statusOf(p: Period, declared: boolean): DeclarationStatus {
  if (declared) return "DECLARED"
  if (p.isCurrent) return "CURRENT"
  if (!p.isPeriodPast) return "UPCOMING"
  if (!p.isDeadlinePast) return "TO_DECLARE"
  return p.deadline >= TRACKED_FROM ? "LATE" : "PAST"
}

/** Périodes de déclaration d'une année, avec leur état. */
export function trackPeriods(
  settings: UrssafSettings,
  year: number,
  entries: EntryForPeriod[],
  declarations: UrssafDeclaration[]
): TrackedPeriod[] {
  const frequency = settings.declarationFrequency
  const monthly = frequency === "MONTHLY"
  const build = monthly ? buildMonthlyPeriods : buildQuarterlyPeriods
  return build(year, entries, (date) => urssafRatesAt(settings, date)).map((p, i) => {
    const period = i + 1
    const declaration =
      declarations.find((d) => d.frequency === frequency && d.year === year && d.period === period) ?? null
    return {
      ...p,
      frequency,
      year,
      period,
      shortLabel: monthly ? `${frMonthName(i)} ${year}` : `T${period} ${year}`,
      status: statusOf(p, declaration !== null),
      declaration,
      revenueChanged: declaration !== null && declarableRevenue(p.brut) !== Math.round(declaration.revenue),
    }
  })
}

/** Périodes à déclarer maintenant (retards compris), la plus urgente d'abord. */
export function pendingDeclarations(periods: TrackedPeriod[]): TrackedPeriod[] {
  return periods
    .filter((p) => p.status === "TO_DECLARE" || p.status === "LATE")
    .sort((a, b) => a.deadline.getTime() - b.deadline.getTime())
}

/**
 * Années dont il faut suivre les déclarations : celles d'activité, plus l'année
 * précédente (en janvier, sa dernière déclaration reste à faire, même à 0 €).
 */
export function trackedYears(available: number[], currentYear = new Date().getFullYear()): number[] {
  const previous = currentYear - 1 >= TRACKED_FROM.getFullYear() ? [currentYear - 1] : []
  return Array.from(new Set([...available, currentYear, ...previous])).sort((a, b) => b - a)
}
