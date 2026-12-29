// Règles des devis partagées par l'éditeur, les listes, les mails et le PDF :
// date de validité, jours restants, niveaux de relance, montant d'acompte.

const DAY = 86_400_000

/** « 2026-12-16 » (jour local) d'une date ISO ou d'un objet Date. */
export function dayKey(value: string | Date): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10)
  const d = typeof value === "string" ? new Date(value) : value
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function utcDay(key: string) {
  const [y, m, d] = key.split("-").map(Number)
  return Date.UTC(y, m - 1, d)
}

/** Date de validité par défaut : `days` jours après la date d'émission (AAAA-MM-JJ). */
export function defaultValidUntil(issuedAt: string, days: number): string {
  return new Date(utcDay(dayKey(issuedAt)) + Math.round(days) * DAY).toISOString().slice(0, 10)
}

/** Jours entre aujourd'hui et la date de validité (0 = expire ce soir, négatif = expiré). */
export function daysLeft(validUntil: string, today: Date = new Date()): number {
  return Math.round((utcDay(dayKey(validUntil)) - utcDay(dayKey(today))) / DAY)
}

/** Libellé court de l'échéance d'un devis envoyé. */
export function validityLabel(validUntil: string | null, today: Date = new Date()): string | null {
  if (!validUntil) return null
  const n = daysLeft(validUntil, today)
  if (n < 0) return `Expiré depuis ${-n} j`
  if (n === 0) return "Expire ce soir"
  if (n === 1) return "Expire demain"
  return `Expire dans ${n} j`
}

export const QUOTE_REMINDER_LABELS = ["Relancer", "Dernière relance"] as const

/** Niveau de la prochaine relance d'un devis : 1 (suivi), puis 2 (dernière relance). */
export function nextQuoteReminderLevel(reminderCount: number): 1 | 2 {
  return reminderCount >= 1 ? 2 : 1
}

/** Montant d'un acompte de `percent` % sur `total`, arrondi au centime. */
export function depositAmount(total: number, percent: number): number {
  return Math.round(total * percent) / 100
}

/** Le devis peut-il être modifié sans avertissement ? (brouillon seulement) */
export function isQuoteLocked(status: string): boolean {
  return status !== "DRAFT"
}
