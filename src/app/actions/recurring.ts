// Factures récurrentes : commandes Rust (src-tauri/src/recurring.rs).
import { call, mutate } from "@/lib/data"
import type { InvoiceStatus, RecurringInterval } from "@/lib/enums"

export type RecurringLine = { label: string; unitPrice: number; quantity: number; productId: string | null; vatRate: number | null }

export type RecurringTemplate = {
  id: string
  title: string
  interval: RecurringInterval
  nextDate: string
  /** Jour du mois voulu : une série du 31 passe par le 28 février puis revient au 31. */
  dayOfMonth: number
  /** Échéance pour laquelle le titre et les libellés sont écrits (cf. textFor). */
  textDate: string
  endDate: string | null
  paused: boolean
  paymentDays: number | null
  /** Régime choisi à la main ; null = habituel du client, recalculé à chaque facture. */
  vatTreatment: string | null
  operationNature: string | null
  deliveryAddress: string | null
  deliveryPostalCode: string | null
  deliveryCity: string | null
  deliveryCountry: string | null
  contactId: string
  createdAt: string
  updatedAt: string
  lines: RecurringLine[]
}

export type RecurringInvoice = RecurringTemplate & {
  state: "ACTIVE" | "PAUSED" | "ENDED"
  contactName: string
  contact: { email: string | null } | null
  total: number
  lastInvoice: { id: string; number: string; status: InvoiceStatus; issuedAt: string } | null
}

export type RecurringInput = {
  contactId: string
  title: string
  interval: RecurringInterval
  nextDate: string
  endDate: string | null
  paymentDays: number | null
  /** Régime choisi à la main ; null = habituel du client, recalculé à chaque facture. */
  vatTreatment: string | null
  /** GOODS, SERVICES ou MIXED ; "" = celle des paramètres fiscaux. */
  operationNature: string
  delivery: { address: string; postalCode: string; city: string; country: string } | null
  lines: { productId?: string; label: string; unitPrice: number; quantity: number; vatRate: number | null }[]
}

export type RecurringDraft = {
  id: string
  title: string | null
  issuedAt: string
  contactId: string
  contactName: string
  total: number
}

export async function getRecurringInvoices() {
  return call<RecurringInvoice[]>("get_recurring_invoices")
}

/** Brouillons préparés automatiquement, à relire et envoyer. */
export async function getRecurringDrafts() {
  return call<RecurringDraft[]>("get_recurring_drafts")
}

export async function saveRecurringInvoice(id: string | null, data: RecurringInput) {
  return mutate<string>("save_recurring_invoice", { id, data })
}

export async function setRecurringInvoicePaused(id: string, paused: boolean) {
  await mutate("set_recurring_invoice_paused", { id, paused })
}

export async function deleteRecurringInvoice(id: string) {
  await mutate("delete_recurring_invoice", { id })
}

export async function getDueRecurringInvoices() {
  return call<RecurringTemplate[]>("get_due_recurring_invoices")
}

export async function createRecurringDraft(
  id: string,
  plan: { date: string; updatedAt: string; title: string; labels: string[] }
) {
  return call<boolean>("create_recurring_draft", { id, plan })
}
