/**
 * Numérotation des factures et avoirs (mêmes règles que src-tauri/src/numbering.rs) :
 * numéro provisoire « BROUILLON-XXXXXXXX » tant que la pièce est un brouillon,
 * puis numéro définitif à l'émission dans une série annuelle continue
 * (FAC-AAAA-NNNN, avoirs AV-AAAA-NNNN), dans l'ordre des dates d'émission.
 * Fonctions pures, partagées par le serveur MCP : aucun import.
 */

export const PROVISIONAL_PREFIX = "BROUILLON-"

/** Numéro provisoire d'un brouillon, dérivé de son identifiant (« c » + caractères aléatoires). */
export function provisionalNumber(id: string): string {
  return PROVISIONAL_PREFIX + id.slice(1, 9).toUpperCase()
}

export function isProvisional(number: string): boolean {
  return number.toUpperCase().startsWith(PROVISIONAL_PREFIX)
}

/** Préfixe de la série : « FAC-2026- », ou « AV-2026- » pour un avoir. */
export function seriesPrefix(type: string, year: number): string {
  return `${type === "CREDIT_NOTE" ? "AV" : "FAC"}-${String(year).padStart(4, "0")}-`
}

/** Rang dans la série si `number` en fait partie (« FAC-2026-0012 » → 12), sinon null. */
export function sequenceIn(number: string, prefix: string): number | null {
  if (!number.startsWith(prefix)) return null
  const rest = number.slice(prefix.length)
  return /^\d+$/.test(rest) ? parseInt(rest, 10) : null
}

export function formatNumber(prefix: string, seq: number): string {
  return prefix + String(seq).padStart(4, "0")
}

export type NumberedInvoice = { number: string; type: string; issuedAt: string }

const dayOf = (iso: string) => iso.slice(0, 10)
const frDate = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`

/** Série annuelle (FAC-AAAA- / AV-AAAA-) à laquelle appartient un numéro, ou null (brouillon, ancien format). */
function annualSeries(number: string, type: string): string | null {
  const m = /^(FAC|AV)-(\d{4})-\d+$/.exec(number)
  if (!m) return null
  const prefix = seriesPrefix(type, parseInt(m[2], 10))
  return number.startsWith(prefix) ? prefix : null
}

/**
 * Numéro définitif à attribuer à une pièce émise le `issuedAt`, au vu des
 * autres pièces de l'utilisateur. Lève une erreur si la date précède celle de
 * la dernière pièce numérotée de la même catégorie (factures ou avoirs).
 */
export function nextDefinitiveNumber(type: string, issuedAt: string, others: NumberedInvoice[]): string {
  const day = dayOf(issuedAt)
  const isCredit = type === "CREDIT_NOTE"
  const sameKind = others.filter((o) => (o.type === "CREDIT_NOTE") === isCredit && annualSeries(o.number, o.type))
  const last = sameKind.reduce<NumberedInvoice | null>(
    (best, o) => (!best || dayOf(o.issuedAt) > dayOf(best.issuedAt) ? o : best),
    null
  )
  if (last && day < dayOf(last.issuedAt)) {
    throw new Error(
      `Numérotation chronologique : ${isCredit ? "l'avoir" : "la facture"} ${last.number} est datée du ${frDate(dayOf(last.issuedAt))}. Choisissez une date d'émission à partir de ce jour.`
    )
  }
  const prefix = seriesPrefix(type, parseInt(day.slice(0, 4), 10))
  const max = sameKind.reduce((m, o) => Math.max(m, sequenceIn(o.number, prefix) ?? 0), 0)
  return formatNumber(prefix, max + 1)
}
