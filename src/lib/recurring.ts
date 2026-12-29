// Factures récurrentes : fréquences, échéances et textes de chaque période.
// La règle des échéances est la même que dans src-tauri/src/recurring.rs, qui
// fait foi ; ici elle sert à l'aperçu. Fonctions pures.
import type { RecurringInterval } from "@/lib/enums"
import { shiftMonthsInText } from "@/lib/invoice-duplicate"
import { dayKey } from "@/lib/quote-terms"

export const RECURRING_INTERVALS: { value: RecurringInterval; label: string; months: number }[] = [
  { value: "MONTHLY", label: "Tous les mois", months: 1 },
  { value: "QUARTERLY", label: "Tous les trimestres", months: 3 },
  { value: "SEMIANNUAL", label: "Tous les six mois", months: 6 },
  { value: "ANNUAL", label: "Tous les ans", months: 12 },
]

const byValue = (interval: RecurringInterval) =>
  RECURRING_INTERVALS.find((i) => i.value === interval) ?? RECURRING_INTERVALS[0]

export const intervalLabel = (interval: RecurringInterval) => byValue(interval).label

const parts = (day: string) => day.slice(0, 10).split("-").map(Number) as [number, number, number]

/** Même jour `months` mois plus tard, ramené au dernier jour des mois courts. */
export function addMonthsToDay(day: string, months: number, wantedDay = parts(day)[2]): string {
  const [y, m] = parts(day)
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  const month = index - year * 12
  const last = new Date(year, month + 1, 0).getDate()
  return dayKey(new Date(year, month, Math.min(wantedDay, last)))
}

export function addDays(day: string, days: number): string {
  const [y, m, d] = parts(day)
  return dayKey(new Date(y, m - 1, d + days))
}

/** Nombre de jours de `from` à `to`. */
export function daysBetween(from: string, to: string): number {
  const utc = (day: string) => {
    const [y, m, d] = parts(day)
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((utc(to) - utc(from)) / 86_400_000)
}

/** Les `count` prochaines échéances à partir de `next`, sans dépasser `end`. */
export function upcomingDates(
  next: string,
  interval: RecurringInterval,
  count: number,
  end?: string | null,
  wantedDay = parts(next)[2]
): string[] {
  const { months } = byValue(interval)
  return Array.from({ length: count }, (_, i) => addMonthsToDay(next, i * months, wantedDay)).filter(
    (d) => !end || d <= end.slice(0, 10)
  )
}

/** Texte écrit pour l'échéance `writtenFor`, avec ses mois décalés pour l'échéance `date`. */
export function textFor(text: string, writtenFor: string, date: string): string {
  const [y1, m1] = parts(writtenFor)
  const [y2, m2] = parts(date)
  return shiftMonthsInText(text, (y2 - y1) * 12 + (m2 - m1))
}

/**
 * Première échéance d'une série créée depuis une facture : un intervalle après
 * son émission, puis autant qu'il faut pour ne pas tomber dans le passé.
 */
export function firstDateAfter(issuedAt: string, interval: RecurringInterval, today: string): string {
  const { months } = byValue(interval)
  let n = 1
  while (addMonthsToDay(issuedAt, n * months) < today) n++
  return addMonthsToDay(issuedAt, n * months)
}
