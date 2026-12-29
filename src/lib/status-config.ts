type BadgeVariant = "neutral" | "info" | "success" | "warning" | "danger" | "muted"
type StatusEntry = { label: string; variant: BadgeVariant }

export type InvoiceStatus = "DRAFT" | "SENT" | "PAID" | "OVERDUE" | "CANCELLED"
export type QuoteStatus = "DRAFT" | "SENT" | "ACCEPTED" | "REJECTED" | "EXPIRED"

export const invoiceStatusConfig: Record<InvoiceStatus, StatusEntry> = {
  DRAFT: { label: "Brouillon", variant: "neutral" },
  SENT: { label: "Envoyée", variant: "info" },
  PAID: { label: "Payée", variant: "success" },
  OVERDUE: { label: "En retard", variant: "danger" },
  CANCELLED: { label: "Annulée", variant: "muted" },
}

export const quoteStatusConfig: Record<QuoteStatus, StatusEntry> = {
  DRAFT: { label: "Brouillon", variant: "neutral" },
  SENT: { label: "Envoyé", variant: "info" },
  ACCEPTED: { label: "Accepté", variant: "success" },
  REJECTED: { label: "Refusé", variant: "danger" },
  EXPIRED: { label: "Expiré", variant: "warning" },
}

/** Statuts proposés pour une facture : une pièce émise ne redevient pas brouillon,
 * une facture annulée repasse par « Envoyée » avant d'être payée. */
export function nextInvoiceStatuses(current: InvoiceStatus): InvoiceStatus[] {
  return (Object.keys(invoiceStatusConfig) as InvoiceStatus[]).filter(
    (s) => s === current || !((s === "DRAFT" && current !== "DRAFT") || (s === "PAID" && current === "CANCELLED"))
  )
}

type StepsProps = {
  steps: { label: string }[]
  current: number
  tone: "default" | "success" | "danger"
  cancelled?: boolean
}

/** Frise de progression d'une facture : Brouillon → Envoyée → Payée (ou En retard / Annulée). */
export function invoiceSteps(status: InvoiceStatus): StepsProps {
  const last = status === "OVERDUE" ? "En retard" : status === "CANCELLED" ? "Annulée" : "Payée"
  const steps = [{ label: "Brouillon" }, { label: "Envoyée" }, { label: last }]
  switch (status) {
    case "DRAFT": return { steps, current: 0, tone: "default" }
    case "SENT": return { steps, current: 1, tone: "default" }
    case "PAID": return { steps, current: 2, tone: "success" }
    case "OVERDUE": return { steps, current: 2, tone: "danger" }
    case "CANCELLED": return { steps, current: 2, tone: "default", cancelled: true }
  }
}

/** Frise de progression d'un devis : Brouillon → Envoyé → Accepté (ou Refusé / Expiré). */
export function quoteSteps(status: QuoteStatus): StepsProps {
  const last = status === "REJECTED" ? "Refusé" : status === "EXPIRED" ? "Expiré" : "Accepté"
  const steps = [{ label: "Brouillon" }, { label: "Envoyé" }, { label: last }]
  switch (status) {
    case "DRAFT": return { steps, current: 0, tone: "default" }
    case "SENT": return { steps, current: 1, tone: "default" }
    case "ACCEPTED": return { steps, current: 2, tone: "success" }
    case "REJECTED": return { steps, current: 2, tone: "danger" }
    case "EXPIRED": return { steps, current: 2, tone: "default", cancelled: true }
  }
}
