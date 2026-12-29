// PDF des factures et devis à partir des lignes brutes de la base (export ZIP,
// synchronisation Paperless) : mêmes rendus que l'envoi par e-mail.
import { pdf } from "@react-pdf/renderer"
import type { InvoiceIssuer } from "@/app/actions/invoices"
import { QuotePDFDocument } from "@/components/quote-pdf-document"
import type { PDFInvoiceContactInfo } from "@/components/invoice-pdf-document"
import { renderInvoiceFacturX } from "@/lib/invoice-mailer"
import { toPdfInvoiceData } from "@/lib/einvoice"
import { vatTreatmentOf } from "@/lib/vat"

type Line = { label: string; quantity: number; unitPrice: number | string; vatRate?: number | null }

export type RawInvoice = Parameters<typeof toPdfInvoiceData>[0]

export type RawQuote = {
  number: string
  title: string | null
  issuedAt: string
  dailyRate: number | null
  validUntil?: string | null
  vatMention?: boolean | number
  vatTreatment?: string | null
  paymentTerms?: string | null
  executionDelay?: string | null
  notes?: string | null
  lines: Line[]
}

/**
 * Facture ou avoir en Factur-X. Si l'intégration du XML échoue, le PDF simple
 * est renvoyé avec l'erreur dans `warning`.
 */
export async function renderInvoicePdf(inv: RawInvoice, contact: PDFInvoiceContactInfo, issuer: InvoiceIssuer) {
  const rendered = await renderInvoiceFacturX({ pdfData: toPdfInvoiceData(inv), contact, issuer })
  try {
    return { bytes: await rendered.facturX(), warning: null as string | null }
  } catch (e) {
    return { bytes: rendered.pdf, warning: `Factur-X non intégré (${e instanceof Error ? e.message : e}), PDF simple` }
  }
}

export async function renderQuotePdf(quote: RawQuote, contact: PDFInvoiceContactInfo, issuer: InvoiceIssuer) {
  const blob = await pdf(
    <QuotePDFDocument
      quote={{
        number: quote.number,
        title: quote.title,
        createdAt: quote.issuedAt,
        dailyRate: quote.dailyRate != null ? String(quote.dailyRate) : null,
        validUntil: quote.validUntil ?? null,
        vatTreatment: vatTreatmentOf(quote),
        paymentTerms: quote.paymentTerms ?? null,
        executionDelay: quote.executionDelay ?? null,
        notes: quote.notes ?? null,
        lines: quote.lines.map((l) => ({ label: l.label, quantity: l.quantity, unitPrice: String(l.unitPrice), vatRate: l.vatRate ?? null })),
      }}
      contact={contact}
      issuer={issuer}
    />
  ).toBlob()
  return new Uint8Array(await blob.arrayBuffer())
}
