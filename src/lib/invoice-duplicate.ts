/**
 * Duplication d'une facture pour une autre période (facturation mensuelle d'un
 * contrat) : détection du mois facturé et réécriture des mois cités dans le titre
 * et les libellés. Fonctions pures, partagées par la server action, la boîte de
 * dialogue (aperçu) et le serveur MCP : aucun import.
 */

export type Period = { month: number; year: number } // month : 1-12

export const MONTH_NAMES = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
]

const MONTH_ALIASES: Record<string, number> = {
  ...Object.fromEntries(MONTH_NAMES.map((name, i) => [name, i + 1])),
  fevrier: 2,
  aout: 8,
  decembre: 12,
}

// « octobre », « Octobre 2026 », « DÉCEMBRE 2026 » (mot entier, année facultative)
const MONTH_NAME_RE = new RegExp(
  `(?<![\\p{L}\\d])(${Object.keys(MONTH_ALIASES).join("|")})(?![\\p{L}])(\\s+(\\d{4})(?!\\d))?`,
  "giu"
)
// « 10/2026 », « 1/2027 » (pas une date complète comme 15/10/2026)
const NUMERIC_RE = /(?<![\d/])(0?[1-9]|1[0-2])\/(\d{4})(?!\d)/g

// Élision devant le nouveau mois : « d'octobre » → « de novembre », « de mars » → « d'avril ».
const VOWEL_MONTHS = "avril|ao[uû]t|octobre"
const CONSONANT_MONTHS = "janvier|f[ée]vrier|mars|mai|juin|juillet|septembre|novembre|d[ée]cembre"
const ELIDE_RE = new RegExp(`(?<!\\p{L})([dD])e\\s+(?=(?:${VOWEL_MONTHS})(?!\\p{L}))`, "giu")
const UNELIDE_RE = new RegExp(`(?<!\\p{L})([dD])['’](?=(?:${CONSONANT_MONTHS})(?!\\p{L}))`, "giu")

function fixElision(text: string) {
  return text.replace(ELIDE_RE, "$1'").replace(UNELIDE_RE, "$1e ")
}

const toIndex = (p: Period) => p.year * 12 + (p.month - 1)
const fromIndex = (i: number): Period => ({ year: Math.floor(i / 12), month: (i % 12) + 1 })

export function addMonths(p: Period, delta: number): Period {
  return fromIndex(toIndex(p) + delta)
}

export function formatPeriod(p: Period): string {
  return `${MONTH_NAMES[p.month - 1]} ${p.year}`
}

function matchCase(source: string, word: string) {
  if (source === source.toUpperCase()) return word.toUpperCase()
  if (source[0] === source[0].toUpperCase()) return word[0].toUpperCase() + word.slice(1)
  return word
}

/** Mois sans année : l'année retenue est celle qui le rapproche le plus de la date d'émission. */
function closestYear(month: number, reference: Date): number {
  const ref = toIndex({ month: reference.getMonth() + 1, year: reference.getFullYear() })
  const years = [-1, 0, 1].map((d) => reference.getFullYear() + d)
  return years.reduce((best, y) =>
    Math.abs(toIndex({ month, year: y }) - ref) < Math.abs(toIndex({ month, year: best }) - ref) ? y : best
  )
}

/**
 * Période facturée : premier mois cité dans le titre puis dans les libellés,
 * sinon le mois de la date d'émission.
 */
export function detectPeriod(texts: (string | null | undefined)[], issuedAt: Date): Period {
  for (const text of texts) {
    if (!text) continue
    const candidates: { at: number; period: Period }[] = []
    const name = new RegExp(MONTH_NAME_RE.source, MONTH_NAME_RE.flags).exec(text)
    if (name) {
      const month = MONTH_ALIASES[name[1].toLowerCase()]
      const year = name[3] ? parseInt(name[3], 10) : closestYear(month, issuedAt)
      candidates.push({ at: name.index, period: { month, year } })
    }
    const numeric = new RegExp(NUMERIC_RE.source, NUMERIC_RE.flags).exec(text)
    if (numeric) {
      candidates.push({
        at: numeric.index,
        period: { month: parseInt(numeric[1], 10), year: parseInt(numeric[2], 10) },
      })
    }
    if (candidates.length) return candidates.sort((a, b) => a.at - b.at)[0].period
  }
  return { month: issuedAt.getMonth() + 1, year: issuedAt.getFullYear() }
}

/**
 * Décale de `delta` mois chaque mois cité dans le texte (« octobre 2026 » →
 * « novembre 2026 », « 12/2026 » → « 01/2027 », « octobre » → « novembre »).
 * Le mois de la période source devient donc le mois cible, et une plage
 * (« octobre à décembre 2026 ») est décalée en bloc.
 */
export function shiftMonthsInText(text: string, delta: number): string {
  if (delta === 0) return text
  const shifted = text
    .replace(MONTH_NAME_RE, (_all, word: string, yearPart: string | undefined, year: string | undefined) => {
      const month = MONTH_ALIASES[word.toLowerCase()]
      if (year) {
        const next = addMonths({ month, year: parseInt(year, 10) }, delta)
        const spacing = yearPart!.slice(0, yearPart!.length - year.length)
        return `${matchCase(word, MONTH_NAMES[next.month - 1])}${spacing}${next.year}`
      }
      const next = addMonths({ month, year: 2000 }, delta)
      return matchCase(word, MONTH_NAMES[next.month - 1])
    })
    .replace(NUMERIC_RE, (_all, m: string, y: string) => {
      const next = addMonths({ month: parseInt(m, 10), year: parseInt(y, 10) }, delta)
      const mm = m.length === 2 ? String(next.month).padStart(2, "0") : String(next.month)
      return `${mm}/${next.year}`
    })
  return fixElision(shifted)
}

const DAY_MS = 24 * 3600 * 1000

/** Jour local `days` jours plus tard (en jours de calendrier : insensible au changement d'heure). */
function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days)
}

export type DuplicateSource = {
  title: string | null
  issuedAt: Date
  dueDate: Date | null
  lines: { label: string }[]
}

/**
 * Plan de la copie : titre et libellés réécrits pour la période cible, émise
 * aujourd'hui (`today`), échéance avec le même délai de paiement que la source.
 */
export function planInvoiceDuplicate(source: DuplicateSource, target: Period, today: Date) {
  const from = detectPeriod([source.title, ...source.lines.map((l) => l.label)], source.issuedAt)
  const delta = toIndex(target) - toIndex(from)
  const dueOffsetDays = source.dueDate
    ? Math.round((source.dueDate.getTime() - source.issuedAt.getTime()) / DAY_MS)
    : null

  return {
    from,
    target,
    title: source.title ? shiftMonthsInText(source.title, delta) : null,
    labels: source.lines.map((l) => shiftMonthsInText(l.label, delta)),
    issuedAt: today,
    dueDate: dueOffsetDays === null ? null : addDays(today, dueOffsetDays),
    dueOffsetDays,
  }
}
