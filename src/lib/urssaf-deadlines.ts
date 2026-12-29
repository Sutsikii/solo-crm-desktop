// Échéances de déclaration URSSAF du micro-entrepreneur.
//
// Règle (Urssaf / service-public) : le CA d'un mois se déclare au plus tard le
// dernier jour du mois suivant ; en trimestriel, le 30/04, 31/07, 31/10 et
// 31/01. Si ce jour tombe un samedi, un dimanche ou un jour férié, l'échéance
// est reportée au jour ouvré suivant, sauf exception annoncée par l'Urssaf
// (voir NO_POSTPONE).

import rules from "../shared/fiscal-rules.json"

/**
 * Échéances que l'Urssaf a explicitement maintenues sans report (AAAA-MM-JJ),
 * dans src/shared/fiscal-rules.json. Ex. : CA de septembre / T3 2026, samedi
 * 31/10/2026, sans report au lundi.
 */
const NO_POSTPONE = new Set<string>(rules.urssafNoPostpone)

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

/** Dimanche de Pâques (algorithme de Meeus/Butcher, calendrier grégorien). */
export function easterSunday(year: number): Date {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(year, month - 1, day)
}

/** Jours fériés nationaux (métropole) d'une année, en clés AAAA-MM-JJ. */
export function frenchHolidays(year: number): Set<string> {
  const easter = easterSunday(year)
  const plus = (n: number) => new Date(year, easter.getMonth(), easter.getDate() + n)
  const fixed = [
    [0, 1], [4, 1], [4, 8], [6, 14], [7, 15], [10, 1], [10, 11], [11, 25],
  ].map(([m, d]) => new Date(year, m, d))
  return new Set([...fixed, plus(1), plus(39), plus(50)].map(dateKey))
}

export function isBusinessDay(d: Date): boolean {
  const dow = d.getDay()
  return dow !== 0 && dow !== 6 && !frenchHolidays(d.getFullYear()).has(dateKey(d))
}

/** Applique le report au jour ouvré suivant (sauf exception Urssaf). */
export function postponeDeadline(legal: Date): Date {
  if (NO_POSTPONE.has(dateKey(legal))) return legal
  const d = new Date(legal.getFullYear(), legal.getMonth(), legal.getDate())
  while (!isBusinessDay(d)) d.setDate(d.getDate() + 1)
  return d
}

/**
 * Échéance de la déclaration d'une période qui se termine avec le mois
 * `lastMonth` (0-11) de `year` : fin du mois suivant, reportée si besoin.
 */
export function urssafDeadline(year: number, lastMonth: number): Date {
  return postponeDeadline(new Date(year, lastMonth + 2, 0))
}
