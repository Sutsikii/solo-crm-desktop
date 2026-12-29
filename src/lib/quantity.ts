// Quantités des lignes de devis et de factures : décimales possibles
// (0,5 jour, 1,25 heure), arrondies à 2 décimales comme côté Rust (billing.rs).

const round2 = (x: number) => Math.round(x * 100) / 100

/** Lit une quantité saisie (« 0,5 », « 1.25 », « 2 ») ; null si vide, invalide ou ≤ 0. */
export function parseQuantity(value: string | number | null | undefined): number | null {
  if (value == null) return null
  const text = String(value).trim().replace(/\s/g, "").replace(",", ".")
  if (!/^\d*\.?\d+$|^\d+\.$/.test(text)) return null
  const n = round2(Number(text))
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Quantité à la française pour l'affichage et la saisie : 2, 0,5, 1,25. */
export function formatQuantity(value: number | string | null | undefined): string {
  const n = typeof value === "number" ? value : Number(String(value ?? "").replace(",", "."))
  if (!Number.isFinite(n)) return ""
  return round2(n).toLocaleString("fr-FR", { maximumFractionDigits: 2, useGrouping: false })
}

/** Montant d'une ligne, arrondi au centime (même règle sur le PDF, en base et dans le XML Factur-X). */
export function lineTotal(unitPrice: number | string, quantity: number | string): number {
  const p = typeof unitPrice === "number" ? unitPrice : parseFloat(unitPrice) || 0
  const q = typeof quantity === "number" ? quantity : (parseQuantity(quantity) ?? 0)
  return round2(p * q)
}

/** Total HT d'une liste de lignes : somme des lignes arrondies. */
export function linesTotal(lines: { unitPrice: number | string; quantity: number | string }[]): number {
  return round2(lines.reduce((s, l) => s + lineTotal(l.unitPrice, l.quantity), 0))
}

/** Quantité pour le XML Factur-X (point décimal, sans zéros inutiles). */
export function xmlQuantity(value: number): string {
  return String(round2(value))
}

/** Attributs du champ de saisie d'une quantité : texte, pour accepter la virgule. */
export const quantityInputProps = {
  type: "text",
  inputMode: "decimal",
  pattern: "\\s*\\d*([.,]\\d{1,2})?\\s*",
  title: "Nombre positif, 2 décimales au plus (ex. 0,5)",
  autoComplete: "off",
} as const
