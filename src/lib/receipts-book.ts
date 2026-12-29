// Livre des recettes : regroupement par trimestre, totaux et lignes d'export.
// Les données viennent de la commande Rust get_receipts_book (receipts.rs).
import { PAYMENT_METHODS, paymentMethodLabel } from "@/lib/payment-methods"

export type ReceiptEntry = {
  id: string
  /** Date d'encaissement (ISO, minuit UTC pour une date saisie). */
  paidAt: string
  /** N° de facture ; pour une recette hors CRM, sa référence (facultative). */
  number: string | null
  /** EXTERNAL : recette hors CRM, saisie à la main. */
  type: "STANDARD" | "DEPOSIT" | "BALANCE" | "CREDIT_NOTE" | "EXTERNAL"
  title: string | null
  contactId: string | null
  client: string | null
  /** Montant HT encaissé ; négatif pour un avoir remboursé. */
  amount: number
  /** TVA encaissée avec ce montant (0 en franchise). */
  vat?: number
  paymentMethod: string | null
  /** Avoir : numéro de la facture d'origine. */
  creditedNumber: string | null
  /** Recette hors CRM (table external_receipt) */
  external?: boolean
}

export type ReceiptQuarter = {
  /** 1 à 4 */
  quarter: number
  label: string
  entries: ReceiptEntry[]
  total: number
  vat: number
}

export const QUARTER_LABELS = ["1er trimestre (janv.-mars)", "2e trimestre (avr.-juin)", "3e trimestre (juil.-sept.)", "4e trimestre (oct.-déc.)"]

const round2 = (x: number) => Math.round(x * 100) / 100

/** Jour d'encaissement « AAAA-MM-JJ », sans décalage de fuseau. */
export function receiptDay(paidAt: string): string {
  return paidAt.slice(0, 10)
}

export function quarterOf(paidAt: string): number {
  return Math.floor((Number(receiptDay(paidAt).slice(5, 7)) - 1) / 3) + 1
}

/** Ordre des numéros ; les recettes hors CRM sans numéro passent après. */
function compareNumbers(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a.localeCompare(b)
}

/** Les 4 trimestres de l'année, vides compris, dans l'ordre chronologique. */
export function groupByQuarter(entries: ReceiptEntry[]): ReceiptQuarter[] {
  const sorted = [...entries].sort(
    (a, b) => receiptDay(a.paidAt).localeCompare(receiptDay(b.paidAt)) || compareNumbers(a.number, b.number)
  )
  return QUARTER_LABELS.map((label, i) => {
    const list = sorted.filter((e) => quarterOf(e.paidAt) === i + 1)
    return { quarter: i + 1, label, entries: list, total: yearTotal(list), vat: yearVat(list) }
  })
}

export function yearTotal(entries: ReceiptEntry[]): number {
  return round2(entries.reduce((s, e) => s + e.amount, 0))
}

export function yearVat(entries: ReceiptEntry[]): number {
  return round2(entries.reduce((s, e) => s + (e.vat ?? 0), 0))
}

/** Le livre n'affiche la TVA que si au moins un encaissement en comporte. */
export function hasVat(entries: ReceiptEntry[]): boolean {
  return entries.some((e) => e.vat)
}

export function unknownMethodCount(entries: ReceiptEntry[]): number {
  return entries.filter((e) => !e.paymentMethod).length
}

/** Nature de la recette : type de pièce, libellé et, pour un avoir, la facture d'origine. */
export function receiptNature(e: ReceiptEntry): string {
  if (e.type === "EXTERNAL") return e.title || "Prestation / vente"
  const kind =
    e.type === "CREDIT_NOTE"
      ? `Remboursement (avoir${e.creditedNumber ? ` sur ${e.creditedNumber}` : ""})`
      : e.type === "DEPOSIT"
        ? "Acompte"
        : e.type === "BALANCE"
          ? "Solde"
          : "Prestation / vente"
  return e.title ? `${kind} — ${e.title}` : kind
}

export function formatReceiptDate(paidAt: string): string {
  const [y, m, d] = receiptDay(paidAt).split("-")
  return `${d}/${m}/${y}`
}

/** Montant pour un tableur français : virgule décimale, sans séparateur de milliers. */
export function csvAmount(x: number): string {
  return x.toFixed(2).replace(".", ",")
}

/** Lignes du CSV (séparateur « ; ») : en-tête, encaissements, sous-totaux trimestriels et total annuel. */
export function receiptsBookCsvRows(entries: ReceiptEntry[], year: number): string[][] {
  const withVat = hasVat(entries)
  const amounts = (ht: number, vat: number) => (withVat ? [ht, vat, round2(ht + vat)] : [ht]).map(csvAmount)
  const rows: string[][] = [
    ["Date d'encaissement", "N° de pièce", "Client", "Nature", "Mode de règlement", ...(withVat ? ["Montant HT (€)", "TVA (€)", "Montant TTC (€)"] : ["Montant (€)"])],
  ]
  for (const q of groupByQuarter(entries)) {
    for (const e of q.entries) {
      rows.push([formatReceiptDate(e.paidAt), e.number ?? "", e.client ?? "", receiptNature(e), paymentMethodLabel(e.paymentMethod), ...amounts(e.amount, e.vat ?? 0)])
    }
    rows.push(["", "", "", `Total T${q.quarter} ${year}`, "", ...amounts(q.total, q.vat)])
  }
  rows.push(["", "", "", `Total ${year}`, "", ...amounts(yearTotal(entries), yearVat(entries))])
  return rows
}

// ── Import CSV de recettes hors CRM ─────────────────────────────────────────

export type ParsedExternalReceipt = {
  paidAt: string
  client: string | null
  label: string
  amount: number
  paymentMethod: string
  reference: string | null
}

/** En-tête ou libellé réduit aux lettres et chiffres, sans accents ni majuscules. */
export const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")

/** « 22/12/2023 », « 2023-12-22 » → « 2023-12-22 » ; null si illisible. */
export function parseCsvDate(v: string): string | null {
  const s = v.trim()
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return isValidDay(+m[1], +m[2], +m[3]) ? s : null
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
  if (m && isValidDay(+m[3], +m[2], +m[1])) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`
  return null
}

function isValidDay(y: number, m: number, d: number) {
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

/** « 1 400,00 € », « 700.5 », « -82 » → nombre ; null si illisible. */
export function parseCsvAmount(v: string): number | null {
  let s = v.replace(/[\s\u00a0\u202f€]/g, "")
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".")
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null
  return Math.round(Number(s) * 100) / 100
}

/** Mode de règlement d'après son code (TRANSFER) ou son libellé (« Virement ») ; "" si vide ou inconnu. */
export function parseCsvPaymentMethod(v: string): string {
  const n = norm(v)
  if (!n) return ""
  const found = PAYMENT_METHODS.find((m) => norm(m.value) === n || norm(m.label) === n)
  return found?.value ?? ""
}

/** Lignes non vides d'un CSV et son séparateur (« ; » ou « , »), d'après les en-têtes. */
export function readCsv(text: string): { lines: string[]; sep: string } {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim() !== "")
  const head = lines[0] ?? ""
  return { lines, sep: (head.match(/;/g)?.length ?? 0) >= (head.match(/,/g)?.length ?? 0) ? ";" : "," }
}

export function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = []
  let cur = ""
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"'
        i++
      } else if (c === '"') quoted = false
      else cur += c
    } else if (c === '"') quoted = true
    else if (c === sep) {
      out.push(cur)
      cur = ""
    } else cur += c
  }
  out.push(cur)
  return out.map((s) => s.trim())
}

const COLUMN_ALIASES: Record<keyof ParsedExternalReceipt, string[]> = {
  paidAt: ["date", "datedencaissement", "datedepaiement", "datepaiement", "encaissement"],
  client: ["client"],
  label: ["nature", "libelle", "description", "prestation"],
  amount: ["montant", "montanteur", "paiement", "somme"],
  paymentMethod: ["modedereglement", "reglement", "mode", "moyendepaiement"],
  reference: ["ndepiece", "npiece", "numero", "reference", "facture", "ndefacture"],
}

/**
 * Lit un CSV de recettes hors CRM (séparateur « ; » ou « , », 1re ligne = en-têtes).
 * Colonnes reconnues : Date, Client, Nature, Montant, Mode de règlement, N° de pièce.
 * Date et Montant sont obligatoires ; Nature vaut « Prestation » si absente.
 */
export function parseExternalReceiptsCsv(text: string): { entries: ParsedExternalReceipt[]; errors: string[] } {
  const { lines, sep } = readCsv(text)
  if (lines.length < 2) return { entries: [], errors: ["Le fichier est vide ou n'a pas de ligne après les en-têtes."] }
  const headers = splitCsvLine(lines[0], sep).map(norm)
  const col = (key: keyof ParsedExternalReceipt) => headers.findIndex((h) => COLUMN_ALIASES[key].includes(h))
  const idx = {
    paidAt: col("paidAt"),
    client: col("client"),
    label: col("label"),
    amount: col("amount"),
    paymentMethod: col("paymentMethod"),
    reference: col("reference"),
  }
  const errors: string[] = []
  if (idx.paidAt < 0) errors.push("Colonne « Date » introuvable.")
  if (idx.amount < 0) errors.push("Colonne « Montant » introuvable.")
  if (errors.length) return { entries: [], errors }

  const entries: ParsedExternalReceipt[] = []
  lines.slice(1).forEach((line, i) => {
    const cells = splitCsvLine(line, sep)
    const get = (j: number) => (j >= 0 ? (cells[j] ?? "") : "")
    if (cells.every((c) => c === "")) return
    const n = i + 2
    const paidAt = parseCsvDate(get(idx.paidAt))
    const amount = parseCsvAmount(get(idx.amount))
    if (!paidAt) errors.push(`Ligne ${n} : date « ${get(idx.paidAt)} » illisible (JJ/MM/AAAA attendu).`)
    if (amount === null || amount === 0) errors.push(`Ligne ${n} : montant « ${get(idx.amount)} » illisible.`)
    if (!paidAt || amount === null || amount === 0) return
    entries.push({
      paidAt,
      client: get(idx.client) || null,
      label: get(idx.label) || "Prestation",
      amount,
      paymentMethod: parseCsvPaymentMethod(get(idx.paymentMethod)),
      reference: get(idx.reference) || null,
    })
  })
  return { entries, errors }
}
