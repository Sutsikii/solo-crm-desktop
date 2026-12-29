// Factures : commandes Rust (src-tauri/src/billing.rs). Le PDF Factur-X et le
// HTML de l'e-mail sont rendus ici, avec les mêmes composants que l'app web.
import { getMailSender } from "@/app/actions/mail"
import { call, mutate, invalidate, toBase64 } from "@/lib/data"
import { planInvoiceDuplicate, type Period } from "@/lib/invoice-duplicate"
const mailer = () => import("@/lib/invoice-mailer") // PDF et e-mails chargés à la demande
import type { EmailDraft } from "@/lib/email-draft"
import type { InvoiceStatus, InvoiceType, PaymentMethod } from "@/lib/enums"
import { vatTotals } from "@/lib/vat"
import { dayKey } from "@/lib/quote-terms"
import { toPdfContact, toPdfInvoiceData } from "@/lib/einvoice"

type InvoiceLineInput = {
  productId?: string
  label: string
  unitPrice: number
  quantity: number
  /** Taux de TVA en % ; null ou absent hors TVA française. */
  vatRate?: number | null
}

type InvoiceInput = {
  title?: string
  type?: InvoiceType
  status: InvoiceStatus
  issuedAt?: string | null
  lines: InvoiceLineInput[]
  paidAt?: string | null
  dueDate?: string | null
  quoteId?: string | null
  /** Régime de TVA ; absent = proposé selon le client à la création, inchangé à la modification. */
  vatTreatment?: string
  /** Modification volontaire d'une facture émise (après avertissement). */
  force?: boolean
  /** GOODS, SERVICES ou MIXED ; "" = celle des paramètres fiscaux. */
  operationNature?: string
  /** Adresse de livraison (vide = aucune). */
  delivery?: { address: string; postalCode: string; city: string; country: string }
  /** Mode de règlement ; "" = non renseigné ; absent = inchangé. */
  paymentMethod?: PaymentMethod | ""
}

export type InvoiceLine = {
  id: string
  label: string
  unitPrice: number
  quantity: number
  vatRate?: number | null
  productId: string | null
  invoiceId: string
  createdAt: string
}

export type Invoice = {
  id: string
  number: string
  title: string | null
  type: InvoiceType
  status: InvoiceStatus
  issuedAt: string
  dueDate: string | null
  paidAt: string | null
  paymentMethod?: PaymentMethod | null
  vatMention: boolean
  /** Absent : document antérieur, vatMention fait foi. */
  vatTreatment?: string | null
  reminderCount?: number | null
  lastReminderAt?: string | null
  operationNature?: string | null
  deliveryAddress?: string | null
  deliveryPostalCode?: string | null
  deliveryCity?: string | null
  deliveryCountry?: string | null
  creditedInvoiceId?: string | null
  creditedInvoice?: { number: string; issuedAt: string } | null
  quoteId: string | null
  /** Modèle récurrent qui a préparé la facture. */
  recurringInvoiceId?: string | null
  contactId: string
  userId: string
  createdAt: string
  updatedAt: string
  lines: InvoiceLine[]
}

type ContactBrief = { id: string; firstName: string | null; lastName: string | null; company: string | null }
type ContactFull = ContactBrief & {
  email: string | null
  phone: string | null
  address: string | null
  postalCode?: string | null
  city?: string | null
  country?: string | null
  type?: string
  siren?: string | null
  vatNumber?: string | null
}

export type InvoiceIssuer = {
  name: string
  email: string
  legalForm: string | null
  siret: string | null
  vatNumber: string | null
  address: string | null
  postalCode: string | null
  city: string | null
  phone: string | null
  website: string | null
  iban: string | null
  bic: string | null
  bankName: string | null
  /** Type d'activité des paramètres fiscaux (SALES = vente de marchandises). */
  activityType?: string | null
  vatOnDebits?: boolean | null
}

export async function getAllInvoices() {
  return call<(Invoice & { contact: ContactBrief })[]>("get_all_invoices")
}

export async function getContactInvoices(contactId: string) {
  return call<Invoice[]>("get_contact_invoices", { contactId })
}

export async function getInvoiceForViewer(invoiceId: string) {
  return call<{ invoice: Invoice & { contact: ContactFull }; issuer: InvoiceIssuer } | null>(
    "get_invoice_for_viewer",
    { invoiceId }
  )
}

export async function getInvoiceWithLines(id: string) {
  return call<Invoice | null>("get_invoice_with_lines", { id })
}

export async function createInvoice(contactId: string, data: InvoiceInput) {
  await mutate("create_invoice", { contactId, data })
}

export async function updateInvoice(id: string, contactId: string, data: InvoiceInput) {
  void contactId
  await mutate("update_invoice", { id, data })
}

/**
 * Copie d'une facture pour une autre période (facturation mensuelle) : nouveau
 * brouillon pour le même contact, mois du titre et des libellés réécrits, émis
 * aujourd'hui avec le même délai de paiement. Cf. lib/invoice-duplicate.ts.
 */
export async function duplicateInvoice(id: string, target: Period) {
  if (!Number.isInteger(target.month) || target.month < 1 || target.month > 12 || !Number.isInteger(target.year)) {
    throw new Error("Période invalide")
  }
  const source = await getInvoiceWithLines(id)
  if (!source) throw new Error("Facture introuvable")

  const plan = planInvoiceDuplicate(
    {
      title: source.title,
      issuedAt: new Date(source.issuedAt),
      dueDate: source.dueDate ? new Date(source.dueDate) : null,
      lines: source.lines,
    },
    target,
    new Date()
  )

  return mutate<{ id: string; number: string; contactId: string }>("create_invoice_duplicate", {
    id,
    plan: {
      title: plan.title,
      labels: plan.labels,
      issuedAt: dayKey(plan.issuedAt),
      dueDate: plan.dueDate ? dayKey(plan.dueDate) : null,
    },
  })
}

type EmailData = {
  doc: Invoice & {
    /** Total des avoirs émis sur la facture. */
    credited?: number
    contact: ContactFull & { email: string; type: string; notes: string | null }
  }
  issuer: InvoiceIssuer
}

export async function previewInvoiceEmail(id: string, draft?: EmailDraft) {
  const { doc: invoice, issuer } = await call<EmailData>("get_document_email_data", { kind: "invoice", id })
  return (await mailer()).renderInvoiceEmail({
    number: invoice.number,
    type: invoice.type,
    dueDate: invoice.dueDate ? new Date(invoice.dueDate) : null,
    total: vatTotals(invoice.lines).ttc,
    issuerName: issuer.name,
    sender: (await getMailSender()).name,
    contact: invoice.contact,
    draft,
  })
}

/** PDF Factur-X joint aux envois (facture et relances). */
async function invoiceAttachment(invoice: EmailData["doc"], issuer: InvoiceIssuer) {
  const rendered = await (await mailer()).renderInvoiceFacturX({
    pdfData: toPdfInvoiceData(invoice),
    contact: toPdfContact(invoice.contact),
    issuer,
  })
  return toBase64(await rendered.facturX())
}

export async function sendInvoiceByEmail(id: string, draft?: EmailDraft) {
  const { doc: invoice, issuer } = await call<EmailData>("get_document_email_data", { kind: "invoice", id })
  const content = await invoiceAttachment(invoice, issuer)

  const email = await (await mailer()).renderInvoiceEmail({
    number: invoice.number,
    type: invoice.type,
    dueDate: invoice.dueDate ? new Date(invoice.dueDate) : null,
    total: vatTotals(invoice.lines).ttc,
    issuerName: issuer.name,
    sender: (await getMailSender()).name,
    contact: invoice.contact,
    draft,
  })

  try {
    await call("send_document_email", {
      docKind: "invoice",
      id,
      input: {
        kind: "INVOICE",
        to: email.to,
        subject: email.subject,
        html: email.html,
        attachment: { filename: email.attachmentName, content },
        number: invoice.number,
      },
    })
  } finally {
    // L'échec est journalisé (e-mails du contact) : la page est rafraîchie dans tous les cas.
    invalidate()
  }
}

// ── Relances d'impayés ──────────────────────────────────────────────────────

export type Receivable = {
  id: string
  number: string
  title: string | null
  status: "SENT" | "OVERDUE"
  issuedAt: string
  dueDate: string | null
  contactId: string
  contactName: string
  hasEmail: boolean
  /** Reste dû, avoirs déduits. */
  total: number
  credited: number
  daysLate: number
  reminderCount: number
  lastReminderAt: string | null
}

/** Factures envoyées non payées, les plus en retard d'abord (passage auto « En retard » à l'échéance). */
export async function getReceivables() {
  return call<Receivable[]>("get_receivables")
}

async function renderReminder(invoice: EmailData["doc"], issuer: InvoiceIssuer, draft?: EmailDraft) {
  return (await mailer()).renderInvoiceReminderEmail({
    number: invoice.number,
    issuedAt: new Date(invoice.issuedAt),
    dueDate: invoice.dueDate ? new Date(invoice.dueDate) : null,
    total: vatTotals(invoice.lines).ttc,
    credited: invoice.credited,
    issuerName: issuer.name,
    sender: (await getMailSender()).name,
    level: (await mailer()).nextReminderLevel(invoice.reminderCount ?? 0),
    contact: invoice.contact,
    draft,
  })
}

export async function previewInvoiceReminder(id: string, draft?: EmailDraft) {
  const { doc: invoice, issuer } = await call<EmailData>("get_document_email_data", { kind: "invoice", id })
  return renderReminder(invoice, issuer, draft)
}

/** Relance par e-mail avec la facture en pièce jointe ; le statut ne change pas. */
export async function sendInvoiceReminder(id: string, draft?: EmailDraft) {
  const { doc: invoice, issuer } = await call<EmailData>("get_document_email_data", { kind: "invoice", id })
  const content = await invoiceAttachment(invoice, issuer)
  const email = await renderReminder(invoice, issuer, draft)
  try {
    await call("send_document_email", {
      docKind: "invoice",
      id,
      reminder: true,
      input: {
        kind: "REMINDER",
        to: email.to,
        subject: email.subject,
        html: email.html,
        attachment: { filename: email.attachmentName, content },
        number: invoice.number,
      },
    })
  } finally {
    invalidate()
  }
}

/** Encaissement : date (AAAA-MM-JJ, défaut aujourd'hui) et mode de règlement (absent = non renseigné). */
export async function markInvoicePaid(id: string, payment?: { paidAt?: string; paymentMethod?: PaymentMethod | "" }) {
  await mutate("mark_invoice_paid", { id, paidAt: payment?.paidAt ?? null, paymentMethod: payment?.paymentMethod ?? null })
}

/** Correction d'un encaissement : champ absent = inchangé, paymentMethod "" = non renseigné. */
export async function updateInvoicePayment(id: string, payment: { paidAt?: string; paymentMethod?: PaymentMethod | "" }) {
  await mutate("update_invoice_payment", { id, paidAt: payment.paidAt ?? null, paymentMethod: payment.paymentMethod ?? null })
}

export async function setInvoiceStatus(id: string, status: InvoiceStatus) {
  await mutate("set_invoice_status", { id, status })
}

export async function getRevenueSummary() {
  return call<{ paid: number; depositOnly: number; pending: number } | null>("get_revenue_summary")
}

/** Avoir (série AV) sur une facture émise : brouillon avec les lignes en négatif. */
export async function createCreditNote(id: string) {
  return mutate<{ id: string; number: string; contactId: string }>("create_credit_note", { id })
}

/** Seuls les brouillons se suppriment (refus côté Rust sinon). */
export async function deleteInvoice(id: string, contactId: string) {
  void contactId
  await mutate("delete_invoice", { id })
}
