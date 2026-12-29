// TVA des factures et devis : régimes, mentions légales et montants. Le régime
// proposé pour un client est calculé côté Rust (src-tauri/src/vat.rs), qui
// applique la même règle d'arrondi.
import rules from "../shared/vat-rules.json"
import { lineTotal } from "./quantity"
import { dayKey } from "./quote-terms"
import { CIBS_START, vatFranchiseMention } from "./vat-mention"

export type VatTreatment = "FRANCHISE" | "DOMESTIC" | "REVERSE_CHARGE" | "INTRA_EU_GOODS" | "EXPORT" | "OUTSIDE_SCOPE"

export const VAT_TREATMENTS: { value: VatTreatment; label: string }[] = [
  { value: "FRANCHISE", label: "Franchise de TVA" },
  { value: "DOMESTIC", label: "TVA française" },
  { value: "REVERSE_CHARGE", label: "Autoliquidation (service, pro de l'UE)" },
  { value: "INTRA_EU_GOODS", label: "Livraison de biens dans l'UE" },
  { value: "EXPORT", label: "Exportation hors UE (biens)" },
  { value: "OUTSIDE_SCOPE", label: "Service hors de France (hors UE)" },
]

export const VAT_RATES: number[] = rules.rates
export const DEFAULT_VAT_RATE = 20

/** Régime d'un document ; null : document antérieur, sans régime ni mention. */
export function vatTreatmentOf(doc: { vatTreatment?: string | null; vatMention?: boolean | number | null }): VatTreatment | null {
  const known = VAT_TREATMENTS.find((t) => t.value === doc.vatTreatment)
  return known?.value ?? (doc.vatMention ? "FRANCHISE" : null)
}

export function vatTreatmentLabel(t: VatTreatment): string {
  return VAT_TREATMENTS.find((o) => o.value === t)!.label
}

/**
 * Mention légale du régime, selon la date d'émission : les articles du CGI sont
 * repris dans le CIBS au 1er janvier 2027. L'ancienne référence reste indiquée,
 * les formulations définitives dépendant d'un décret à paraître. Bilingue pour
 * les clients étrangers. Null avec TVA française.
 */
export function vatMentionText(
  treatment: VatTreatment | null,
  issuedAt: string | Date,
  { business = true }: { business?: boolean } = {}
): string | null {
  const cibs = dayKey(issuedAt || new Date()) >= CIBS_START
  const article = (cgi: string, now: string) => (cibs ? `art. ${now} du CIBS (ex-art. ${cgi} du CGI)` : `art. ${cgi} du CGI`)
  switch (treatment) {
    case "FRANCHISE":
      return vatFranchiseMention(issuedAt)
    case "REVERSE_CHARGE":
      return `Autoliquidation : TVA due par le client, ${article("259, 1°", "L. 211-92")}. Reverse charge: VAT due by the customer, art. 196 of Directive 2006/112/EC.`
    case "INTRA_EU_GOODS":
      return `Exonération de TVA, ${article("262 ter, I", "L. 213-13")}. Intra-Community supply exempt from VAT, art. 138 of Directive 2006/112/EC.`
    case "EXPORT":
      return `Exonération de TVA, exportation, ${article("262, I", "L. 213-14")}. Export exempt from French VAT.`
    case "OUTSIDE_SCOPE":
      return `TVA non applicable, ${business ? article("259, 1°", "L. 211-92") : article("259 B", "L. 211-97")}. Not subject to French VAT.`
    default:
      return null
  }
}

export const VAT_ON_DEBITS_MENTION = "Option pour le paiement de la taxe d'après les débits."

/** L'option pour les débits ne concerne que les services soumis à la TVA française. */
export function showsVatOnDebits(treatment: VatTreatment | null, vatOnDebits: unknown, nature: string): boolean {
  return treatment === "DOMESTIC" && Boolean(vatOnDebits) && nature !== "GOODS"
}

// ── Montants ────────────────────────────────────────────────────────────────

type VatLine = { unitPrice: number | string; quantity: number | string; vatRate?: number | null }
export type VatPart = { rate: number; base: number; vat: number }

const cents = (x: number) => Math.round(x * 100)

/** TVA d'une base HT : centimes entiers, arrondi symétrique (un avoir annule exactement sa facture). */
export function vatOf(base: number, rate: number): number {
  const vat = Math.round((Math.abs(cents(base)) * Math.round(rate * 10)) / 1000) / 100
  return base < 0 && vat ? -vat : vat
}

/** Base HT et TVA de chaque taux, taux décroissants. Une ligne sans taux compte à 0 %. */
export function vatBreakdown(lines: VatLine[]): VatPart[] {
  const bases = new Map<number, number>()
  for (const l of lines) {
    const rate = l.vatRate ?? 0
    bases.set(rate, (bases.get(rate) ?? 0) + cents(lineTotal(l.unitPrice, l.quantity)))
  }
  return [...bases]
    .sort((a, b) => b[0] - a[0])
    .map(([rate, base]) => ({ rate, base: base / 100, vat: vatOf(base / 100, rate) }))
}

export type VatTotals = { ht: number; vat: number; ttc: number; parts: VatPart[] }

export function vatTotals(lines: VatLine[]): VatTotals {
  const parts = vatBreakdown(lines)
  const ht = parts.reduce((s, p) => s + cents(p.base), 0)
  const vat = parts.reduce((s, p) => s + cents(p.vat), 0)
  return { ht: ht / 100, vat: vat / 100, ttc: (ht + vat) / 100, parts }
}

/** « 20 % », « 5,5 % ». */
export function formatRate(rate: number): string {
  return `${rate.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`
}

// ── Pays ────────────────────────────────────────────────────────────────────

/** Nom français d'un code pays (« BE » → « Belgique ») ; le code tel quel s'il est inconnu. */
export function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(["fr"], { type: "region" }).of(code.toUpperCase()) ?? code
  } catch {
    return code
  }
}

/** Pays à imprimer sur un document : rien pour un client français. */
export function foreignCountry(code?: string | null): string | null {
  return code && code.toUpperCase() !== "FR" ? countryName(code) : null
}

/** France métropolitaine et outre-mer : client doté d'un SIREN. */
export function isFrenchTerritory(code?: string | null): boolean {
  const c = (code || "FR").toUpperCase()
  return c === "FR" || rules.overseasDepartments.includes(c)
}
