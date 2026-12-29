// Dépenses et registre des achats : catégories, totaux, export et import CSV.
// Les données viennent de la commande Rust get_expense_book (expenses.rs).
import { paymentMethodLabel } from "@/lib/payment-methods"
import {
  QUARTER_LABELS,
  csvAmount,
  formatReceiptDate,
  norm,
  parseCsvAmount,
  parseCsvDate,
  parseCsvPaymentMethod,
  quarterOf,
  readCsv,
  splitCsvLine,
} from "@/lib/receipts-book"

export type ExpenseEntry = {
  id: string
  /** Date de règlement (ISO, minuit UTC). */
  paidAt: string
  supplier: string
  /** Nature de l'achat */
  label: string
  category: string
  /** Montant payé, TTC ; négatif pour un remboursement du fournisseur. */
  amount: number
  paymentMethod: string | null
  /** N° de la facture ou du ticket */
  reference: string | null
  /** Justificatif joint (fichier) */
  documentName: string | null
  documentType: string | null
}

/** Catégories, dans l'ordre d'affichage (liste côté Rust : expenses.rs, CATEGORIES). */
export const EXPENSE_CATEGORIES: { value: string; label: string }[] = [
  { value: "GOODS", label: "Marchandises et matières" },
  { value: "SUBCONTRACTING", label: "Sous-traitance" },
  { value: "SOFTWARE", label: "Logiciels et abonnements" },
  { value: "EQUIPMENT", label: "Matériel" },
  { value: "SUPPLIES", label: "Fournitures" },
  { value: "TELECOM", label: "Téléphone et internet" },
  { value: "TRAVEL", label: "Déplacements" },
  { value: "MEALS", label: "Repas" },
  { value: "ADVERTISING", label: "Publicité" },
  { value: "TRAINING", label: "Formation" },
  { value: "INSURANCE", label: "Assurance" },
  { value: "BANK", label: "Frais bancaires" },
  { value: "PREMISES", label: "Local et loyer" },
  { value: "OTHER", label: "Autre" },
]

export function categoryLabel(category: string): string {
  return EXPENSE_CATEGORIES.find((c) => c.value === category)?.label ?? "Autre"
}

const round2 = (x: number) => Math.round(x * 100) / 100

export function expenseTotal(entries: ExpenseEntry[]): number {
  return round2(entries.reduce((s, e) => s + e.amount, 0))
}

/** Part réglée en espèces : à distinguer des autres règlements dans le registre. */
export function cashTotal(entries: ExpenseEntry[]): number {
  return expenseTotal(entries.filter((e) => e.paymentMethod === "CASH"))
}

export type ExpenseQuarter = { quarter: number; label: string; entries: ExpenseEntry[]; total: number }

/** Les 4 trimestres de l'année, vides compris ; l'ordre reçu (chronologique) est gardé. */
export function expensesByQuarter(entries: ExpenseEntry[]): ExpenseQuarter[] {
  return QUARTER_LABELS.map((label, i) => {
    const list = entries.filter((e) => quarterOf(e.paidAt) === i + 1)
    return { quarter: i + 1, label, entries: list, total: expenseTotal(list) }
  })
}

/** Total par catégorie utilisée, la plus grosse d'abord. */
export function expensesByCategory(entries: ExpenseEntry[]): { category: string; label: string; total: number }[] {
  return EXPENSE_CATEGORIES.map((c) => ({ c, list: entries.filter((e) => e.category === c.value) }))
    .filter(({ list }) => list.length > 0)
    .map(({ c, list }) => ({ category: c.value, label: c.label, total: expenseTotal(list) }))
    .sort((a, b) => b.total - a.total)
}

/** Référence du justificatif : son numéro, sinon le nom du fichier joint. */
export function documentReference(e: ExpenseEntry): string {
  return e.reference ?? e.documentName ?? ""
}

/** Ce qui manque pour un registre complet : mode de règlement, référence du justificatif. */
export function missingDetails(entries: ExpenseEntry[]): { method: number; reference: number } {
  return {
    method: entries.filter((e) => !e.paymentMethod).length,
    reference: entries.filter((e) => !documentReference(e)).length,
  }
}

/** « 2 dépenses sans mode de règlement et 1 sans référence de justificatif » ; null si rien ne manque. */
export function missingDetailsText(entries: ExpenseEntry[]): string | null {
  const { method, reference } = missingDetails(entries)
  const parts = [
    { n: method, what: "sans mode de règlement" },
    { n: reference, what: "sans référence de justificatif" },
  ].filter((p) => p.n > 0)
  if (parts.length === 0) return null
  return parts.map((p, i) => `${p.n}${i === 0 ? ` dépense${p.n > 1 ? "s" : ""}` : ""} ${p.what}`).join(" et ")
}

/** Lignes du CSV (séparateur « ; ») : en-tête, dépenses, sous-totaux trimestriels et total annuel. */
export function expenseBookCsvRows(entries: ExpenseEntry[], year: number): string[][] {
  const total = (label: string, amount: number) => ["", "", "", label, "", "", csvAmount(amount)]
  const rows = [["Date de règlement", "Fournisseur", "Référence du justificatif", "Nature", "Catégorie", "Mode de règlement", "Montant TTC (€)"]]
  for (const q of expensesByQuarter(entries)) {
    for (const e of q.entries) {
      rows.push([
        formatReceiptDate(e.paidAt),
        e.supplier,
        documentReference(e),
        e.label,
        categoryLabel(e.category),
        paymentMethodLabel(e.paymentMethod),
        csvAmount(e.amount),
      ])
    }
    rows.push(total(`Total T${q.quarter} ${year}`, q.total))
  }
  rows.push(total(`Total ${year}`, expenseTotal(entries)))
  rows.push(total("dont espèces", cashTotal(entries)))
  return rows
}

// ── Import CSV ──────────────────────────────────────────────────────────────

export type ParsedExpense = {
  paidAt: string
  supplier: string
  label: string
  category: string
  amount: number
  paymentMethod: string
  reference: string | null
}

const COLUMN_ALIASES: Record<keyof ParsedExpense, string[]> = {
  paidAt: ["date", "datedereglement", "datedepaiement", "datepaiement", "datedachat"],
  supplier: ["fournisseur", "vendeur", "marchand", "beneficiaire"],
  label: ["nature", "libelle", "description", "achat", "objet"],
  category: ["categorie"],
  amount: ["montant", "montantttc", "montanteur", "montantttceur", "prix", "somme"],
  paymentMethod: ["modedereglement", "reglement", "mode", "moyendepaiement"],
  reference: ["referencedujustificatif", "justificatif", "ndepiece", "npiece", "numero", "reference", "facture", "ndefacture"],
}

function parseCategory(v: string): string {
  const n = norm(v)
  return EXPENSE_CATEGORIES.find((c) => norm(c.value) === n || norm(c.label) === n)?.value ?? "OTHER"
}

/**
 * Lit un CSV de dépenses (séparateur « ; » ou « , », 1re ligne = en-têtes), y
 * compris celui exporté par le registre : ses lignes de totaux sont ignorées.
 * Date, Fournisseur et Montant sont obligatoires ; Nature vaut « Achat » si absente.
 */
export function parseExpensesCsv(text: string): { entries: ParsedExpense[]; errors: string[] } {
  const { lines, sep } = readCsv(text)
  if (lines.length < 2) return { entries: [], errors: ["Le fichier est vide ou n'a pas de ligne après les en-têtes."] }
  const headers = splitCsvLine(lines[0], sep).map(norm)
  const idx = Object.fromEntries(
    Object.entries(COLUMN_ALIASES).map(([key, names]) => [key, headers.findIndex((h) => names.includes(h))])
  ) as Record<keyof ParsedExpense, number>
  const errors: string[] = []
  if (idx.paidAt < 0) errors.push("Colonne « Date » introuvable.")
  if (idx.supplier < 0) errors.push("Colonne « Fournisseur » introuvable.")
  if (idx.amount < 0) errors.push("Colonne « Montant » introuvable.")
  if (errors.length) return { entries: [], errors }

  const entries: ParsedExpense[] = []
  lines.slice(1).forEach((line, i) => {
    const cells = splitCsvLine(line, sep)
    const get = (key: keyof ParsedExpense) => (idx[key] >= 0 ? (cells[idx[key]] ?? "") : "")
    if (cells.every((c) => c === "")) return
    if (!get("paidAt") && !get("supplier") && /^(total|dont espèces)/i.test(get("label"))) return
    const n = i + 2
    const paidAt = parseCsvDate(get("paidAt"))
    const amount = parseCsvAmount(get("amount"))
    const supplier = get("supplier")
    if (!paidAt) errors.push(`Ligne ${n} : date « ${get("paidAt")} » illisible (JJ/MM/AAAA attendu).`)
    if (!supplier) errors.push(`Ligne ${n} : fournisseur manquant.`)
    if (!amount) errors.push(`Ligne ${n} : montant « ${get("amount")} » illisible.`)
    if (!paidAt || !supplier || !amount) return
    entries.push({
      paidAt,
      supplier,
      label: get("label") || "Achat",
      category: parseCategory(get("category")),
      amount,
      paymentMethod: parseCsvPaymentMethod(get("paymentMethod")),
      reference: get("reference") || null,
    })
  })
  return { entries, errors }
}
