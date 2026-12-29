// Mise en forme des résultats de la recherche Ctrl+K (global_search, misc.rs).
import { taskDueLabel } from "@/lib/tasks"
import { invoiceStatusConfig, quoteStatusConfig, type InvoiceStatus, type QuoteStatus } from "@/lib/status-config"

export type SearchResultType = "contact" | "invoice" | "quote" | "task" | "card" | "product"

export type SearchResult = {
  id: string
  type: SearchResultType
  title: string
  subtitle: string
  url: string
  /** Factures et devis : client, total HT des lignes, statut. */
  client?: string
  amount?: number
  status?: string
  /** Factures : STANDARD, DEPOSIT ou CREDIT_NOTE. */
  kind?: string
  /** Tâches : échéance (ISO) ou null. */
  dueDate?: string | null
}

/** Ordre d'affichage des groupes. */
export const SEARCH_GROUPS: { type: SearchResultType; label: string }[] = [
  { type: "contact", label: "Contacts" },
  { type: "invoice", label: "Factures" },
  { type: "quote", label: "Devis" },
  { type: "task", label: "Tâches" },
  { type: "card", label: "Idées" },
  { type: "product", label: "Produits" },
]

export function groupSearchResults(results: SearchResult[]) {
  return SEARCH_GROUPS.map((g) => ({ ...g, items: results.filter((r) => r.type === g.type) })).filter(
    (g) => g.items.length > 0,
  )
}

const eur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })

export function formatSearchAmount(amount: number) {
  // Espaces insécables du format français remplacées pour un affichage stable.
  return eur.format(amount).replace(/[\u202f\u00a0]/g, " ")
}

/** Libellé et couleur du statut d'une facture ou d'un devis. */
export function searchStatus(r: SearchResult) {
  if (!r.status) return null
  if (r.type === "invoice") return invoiceStatusConfig[r.status as InvoiceStatus] ?? null
  if (r.type === "quote") return quoteStatusConfig[r.status as QuoteStatus] ?? null
  if (r.type === "task" && r.status === "DONE") return { label: "Faite", variant: "success" as const }
  if (r.type === "card" && r.status === "ARCHIVED") return { label: "Archivée", variant: "neutral" as const }
  return null
}

/** Ligne secondaire : « Client · titre » (avoir/acompte signalés) ; tâche : « Client · échéance ». */
export function searchDetail(r: SearchResult, today: Date = new Date()) {
  if (r.type === "task") {
    const due = r.status !== "DONE" ? taskDueLabel(r.dueDate ?? null, today) : null
    return [r.client, due].filter((s) => s && s.trim()).join(" · ")
  }
  const kind = r.kind === "CREDIT_NOTE" ? "Avoir" : r.kind === "DEPOSIT" ? "Acompte" : null
  return [kind, r.client, r.subtitle].filter((s) => s && s.trim()).join(" · ")
}
