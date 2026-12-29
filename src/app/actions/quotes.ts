// Devis : commandes Rust (src-tauri/src/quotes.rs).
import { getMailSender } from "@/app/actions/mail"
import { call, mutate, invalidate, toBase64 } from "@/lib/data"
const mailer = () => import("@/lib/quote-mailer") // PDF et e-mails chargés à la demande
import type { PDFContactInfo, PDFIssuerInfo, PDFQuoteData } from "@/components/quote-pdf-document"
import type { EmailDraft } from "@/lib/email-draft"
import type { QuoteStatus } from "@/lib/enums"
import { vatTotals, vatTreatmentOf } from "@/lib/vat"
import { nextQuoteReminderLevel } from "@/lib/quote-terms"

type QuoteLineInput = {
  productId?: string
  label: string
  unitPrice: number
  quantity: number
  /** Taux de TVA en % ; null ou absent hors TVA française. */
  vatRate?: number | null
}

export type QuoteInput = {
  title?: string
  status: QuoteStatus
  issuedAt?: string | null
  /** TJM HT : renseigné, chaque ligne est un nombre de jours facturé à ce tarif. */
  dailyRate?: number | null
  lines: QuoteLineInput[]
  /** Champs absents : inchangés à la modification, valeurs par défaut à la création. */
  validUntil?: string | null
  /** Régime de TVA ; absent = proposé selon le client à la création, inchangé à la modification. */
  vatTreatment?: string
  paymentTerms?: string | null
  executionDelay?: string | null
  notes?: string | null
  /** Date de signature (« Bon pour accord ») au passage en « Accepté ». */
  acceptedAt?: string | null
  /** Modification volontaire d'un devis envoyé (après avertissement). */
  force?: boolean
}

export type QuoteLine = {
  id: string
  label: string
  unitPrice: number
  quantity: number
  vatRate?: number | null
  productId: string | null
  quoteId: string
  createdAt: string
}

export type Quote = {
  id: string
  number: string
  title: string | null
  status: QuoteStatus
  issuedAt: string
  dailyRate: number | null
  validUntil: string | null
  vatMention: boolean
  /** Absent : document antérieur, vatMention fait foi. */
  vatTreatment?: string | null
  paymentTerms: string | null
  executionDelay: string | null
  notes: string | null
  sentAt: string | null
  acceptedAt: string | null
  rejectedAt: string | null
  reminderCount: number | null
  lastReminderAt: string | null
  contactId: string
  userId: string
  createdAt: string
  updatedAt: string
  lines: QuoteLine[]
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

export type QuoteIssuer = {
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
  activityType?: string | null
  vatOnDebits?: boolean | null
}

/** Facture issue d'un devis (hors avoirs et factures annulées). */
export type QuoteInvoice = {
  id: string
  number: string
  type: "STANDARD" | "DEPOSIT" | "BALANCE"
  status: string
  issuedAt: string
  total: number
}

export type QuoteDefaults = { validityDays: number; paymentTerms: string; depositRate: number | null }

export async function getAllQuotes() {
  return call<(Quote & { contact: ContactBrief })[]>("get_all_quotes")
}

export async function getContactQuotes(contactId: string) {
  return call<Quote[]>("get_contact_quotes", { contactId })
}

export async function getQuoteForViewer(quoteId: string) {
  return call<{
    quote: Quote & { contact: ContactFull }
    issuer: QuoteIssuer
    invoices: QuoteInvoice[]
    defaults: QuoteDefaults
  } | null>("get_quote_for_viewer", { quoteId })
}

export async function createQuote(contactId: string, data: QuoteInput) {
  return mutate<{ id: string; number: string; contactId: string }>("create_quote", { contactId, data })
}

export async function updateQuote(id: string, contactId: string, data: QuoteInput) {
  void contactId
  await mutate("update_quote", { id, data })
}

/** Statut seul (accepté avec la date de signature, refusé…) ; le contenu reste verrouillé. */
export async function setQuoteStatus(id: string, status: QuoteStatus, acceptedAt?: string | null) {
  await mutate("set_quote_status", { id, status, acceptedAt: acceptedAt ?? null })
}

/** Nouveau devis brouillon (numéro suivant) avec le même contenu. */
export async function duplicateQuote(id: string) {
  return mutate<{ id: string; number: string; contactId: string }>("duplicate_quote", { id })
}

type EmailData = {
  doc: Quote & { contact: ContactFull & { email: string } }
  issuer: QuoteIssuer
}

/** Données du PDF à partir d'un devis enregistré. */
export function quotePdfData(quote: Quote): PDFQuoteData {
  return {
    number: quote.number,
    title: quote.title,
    createdAt: quote.issuedAt,
    dailyRate: quote.dailyRate != null ? String(quote.dailyRate) : null,
    validUntil: quote.validUntil,
    vatTreatment: vatTreatmentOf(quote),
    paymentTerms: quote.paymentTerms,
    executionDelay: quote.executionDelay,
    notes: quote.notes,
    lines: quote.lines.map((l) => ({ label: l.label, quantity: l.quantity, unitPrice: String(l.unitPrice), vatRate: l.vatRate ?? null })),
  }
}

function pdfContact(contact: ContactFull): PDFContactInfo {
  return {
    firstName: contact.firstName,
    lastName: contact.lastName,
    company: contact.company,
    email: contact.email,
    phone: contact.phone,
    address: contact.address,
    postalCode: contact.postalCode ?? null,
    city: contact.city ?? null,
    country: contact.country ?? null,
    type: contact.type,
    siren: contact.siren ?? null,
    vatNumber: contact.vatNumber ?? null,
  }
}

async function attachment(quote: EmailData["doc"], issuer: QuoteIssuer) {
  const bytes = await (await mailer()).renderQuotePdf({
    pdfData: quotePdfData(quote),
    contact: pdfContact(quote.contact),
    issuer: issuer as PDFIssuerInfo,
  })
  return toBase64(bytes)
}

export async function previewQuoteEmail(id: string, draft?: EmailDraft) {
  const { doc: quote, issuer } = await call<EmailData>("get_document_email_data", { kind: "quote", id })
  return (await mailer()).renderQuoteEmail({
    number: quote.number,
    totals: vatTotals(quote.lines),
    issuerName: issuer.name,
    sender: (await getMailSender()).name,
    validUntil: quote.validUntil,
    contact: quote.contact,
    draft,
  })
}

export async function sendQuoteByEmail(id: string, draft?: EmailDraft) {
  const { doc: quote, issuer } = await call<EmailData>("get_document_email_data", { kind: "quote", id })
  const content = await attachment(quote, issuer)
  const email = await (await mailer()).renderQuoteEmail({
    number: quote.number,
    totals: vatTotals(quote.lines),
    issuerName: issuer.name,
    sender: (await getMailSender()).name,
    validUntil: quote.validUntil,
    contact: quote.contact,
    draft,
  })

  try {
    await call("send_document_email", {
      docKind: "quote",
      id,
      input: {
        kind: "QUOTE",
        to: email.to,
        subject: email.subject,
        html: email.html,
        attachment: { filename: email.attachmentName, content },
      },
    })
  } finally {
    invalidate()
  }
}

// ── Relances ────────────────────────────────────────────────────────────────

export type PendingQuote = {
  id: string
  number: string
  title: string | null
  issuedAt: string
  sentAt: string | null
  validUntil: string | null
  /** Jours avant expiration (0 = dernier jour), null sans date de validité. */
  daysLeft: number | null
  contactId: string
  contactName: string
  hasEmail: boolean
  total: number
  reminderCount: number
  lastReminderAt: string | null
}

/** Devis envoyés en attente de réponse, ceux qui expirent le plus tôt d'abord. */
export async function getPendingQuotes() {
  return call<PendingQuote[]>("get_pending_quotes")
}

async function renderReminder(quote: EmailData["doc"], issuer: QuoteIssuer, draft?: EmailDraft) {
  return (await mailer()).renderQuoteReminderEmail({
    number: quote.number,
    title: quote.title,
    issuedAt: quote.sentAt ?? quote.issuedAt,
    totals: vatTotals(quote.lines),
    issuerName: issuer.name,
    sender: (await getMailSender()).name,
    validUntil: quote.validUntil,
    level: nextQuoteReminderLevel(quote.reminderCount ?? 0),
    contact: quote.contact,
    draft,
  })
}

export async function previewQuoteReminder(id: string, draft?: EmailDraft) {
  const { doc: quote, issuer } = await call<EmailData>("get_document_email_data", { kind: "quote", id })
  return renderReminder(quote, issuer, draft)
}

/** Relance par e-mail avec le devis en pièce jointe ; le statut ne change pas. */
export async function sendQuoteReminder(id: string, draft?: EmailDraft) {
  const { doc: quote, issuer } = await call<EmailData>("get_document_email_data", { kind: "quote", id })
  const content = await attachment(quote, issuer)
  const email = await renderReminder(quote, issuer, draft)
  try {
    await call("send_document_email", {
      docKind: "quote",
      id,
      reminder: true,
      input: {
        kind: "REMINDER",
        to: email.to,
        subject: email.subject,
        html: email.html,
        attachment: { filename: email.attachmentName, content },
      },
    })
  } finally {
    invalidate()
  }
}

// ── Conversion en facture ───────────────────────────────────────────────────

export type ConvertMode = "FULL" | "DEPOSIT" | "BALANCE"

/**
 * Crée une facture brouillon à partir du devis et le passe en « Accepté » :
 * complète, d'acompte (`percent` % du total) ou de solde (acomptes déduits).
 * Un devis déjà facturé n'est refacturé qu'avec `force`.
 */
export async function convertQuoteToInvoice(
  id: string,
  options: { mode?: ConvertMode; percent?: number; force?: boolean } = {}
) {
  return mutate<{ id: string; number: string; contactId: string }>("convert_quote_to_invoice", { id, options })
}

export async function deleteQuote(id: string, contactId: string) {
  void contactId
  await mutate("delete_quote", { id })
}
