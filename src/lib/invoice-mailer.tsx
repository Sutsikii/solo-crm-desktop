import { pdf } from "@react-pdf/renderer"
import { render } from "@react-email/render"
import { InvoicePDFDocument } from "@/components/invoice-pdf-document"
import type { PDFInvoiceData, PDFInvoiceContactInfo, PDFInvoiceIssuerInfo } from "@/components/invoice-pdf-document"
import { facturXWarnings, generateFacturXXml } from "@/lib/facturx-xml"
import { facturXData } from "@/lib/einvoice"
import { embedFacturX } from "@/lib/facturx-embed"
import { InvoiceSendTemplate } from "@/emails/invoice-send"
import { resolveEmailDraft, type EmailDraft } from "@/lib/email-draft"

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

function formatDate(d: Date) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(d)
}

function buyerNameOf(contact: { firstName?: string | null; lastName?: string | null; company?: string | null; email: string }) {
  return contact.firstName && contact.lastName
    ? `${contact.firstName} ${contact.lastName}`
    : contact.company ?? contact.email
}

/** Rend l'e-mail exactement tel qu'il sera envoyé (utilisé par l'aperçu et l'envoi). */
export async function renderInvoiceEmail(params: {
  number: string
  type?: string
  dueDate: Date | null
  /** Montant à payer (TTC). */
  total: number
  issuerName: string
  sender?: string
  contact: { firstName?: string | null; lastName?: string | null; company?: string | null; email: string }
  draft?: EmailDraft
}) {
  const isCreditNote = params.type === "CREDIT_NOTE"
  const docLabel = isCreditNote ? "Avoir" : "Facture"
  const defaultBody = isCreditNote
    ? [
        `Bonjour ${buyerNameOf(params.contact)},`,
        `Veuillez trouver ci-joint l'avoir ${params.number} d'un montant de ${formatCurrency(Math.abs(params.total))}.`,
        "Bien cordialement.",
      ].join("\n\n")
    : [
        `Bonjour ${buyerNameOf(params.contact)},`,
        `Veuillez trouver ci-joint la facture ${params.number} d'un montant de ${formatCurrency(params.total)}.${params.dueDate ? ` Échéance : ${formatDate(params.dueDate)}.` : ""}`,
        "Merci pour votre confiance.",
      ].join("\n\n")

  const { subject, body } = resolveEmailDraft(params.draft, {
    subject: `${docLabel} ${params.number}`,
    body: defaultBody,
  })

  const html = await render(
    InvoiceSendTemplate({ issuerName: params.issuerName, sender: params.sender, invoiceNumber: params.number, docLabel, body })
  )
  return {
    to: params.contact.email,
    subject,
    body,
    html,
    attachmentName: `${params.number}.pdf`,
  }
}

export const REMINDER_LEVELS = ["Première relance", "Deuxième relance", "Mise en demeure"] as const

/** Niveau de la prochaine relance (1, 2, puis 3 = mise en demeure) d'après le nombre déjà envoyé. */
export function nextReminderLevel(reminderCount: number) {
  return Math.min(Math.max(reminderCount, 0) + 1, 3) as 1 | 2 | 3
}

/** E-mail de relance d'une facture impayée, de plus en plus ferme selon le niveau. */
export async function renderInvoiceReminderEmail(params: {
  number: string
  issuedAt: Date
  dueDate: Date | null
  /** Montant à payer (TTC). */
  total: number
  /** Avoirs déjà émis sur la facture : la relance ne réclame que le reste dû. */
  credited?: number
  issuerName: string
  sender?: string
  level: 1 | 2 | 3
  contact: { firstName?: string | null; lastName?: string | null; company?: string | null; email: string; type?: string }
  draft?: EmailDraft
}) {
  const due = formatCurrency(params.total - (params.credited ?? 0))
  const amount = params.credited
    ? `${formatCurrency(params.total)} (reste dû après avoir : ${due})`
    : due
  const deadline = params.dueDate
    ? `arrivée à échéance le ${formatDate(params.dueDate)}`
    : `émise le ${formatDate(params.issuedAt)}`
  const daysLate = params.dueDate
    ? Math.max(0, Math.floor((Date.now() - params.dueDate.getTime()) / 86_400_000))
    : 0
  const penalties =
    "Pour rappel, tout retard de paiement entraîne l'application de pénalités au taux de trois fois le taux d'intérêt légal" +
    (params.contact.type === "COMPANY"
      ? ", ainsi qu'une indemnité forfaitaire de 40 € pour frais de recouvrement (art. L441-10 et D441-5 du Code de commerce)."
      : ".")
  const hello = `Bonjour ${buyerNameOf(params.contact)},`

  const variants = {
    1: {
      subject: `Rappel : facture ${params.number} en attente de règlement`,
      heading: "Rappel : facture",
      body: [
        hello,
        `Sauf erreur de ma part, la facture ${params.number} d'un montant de ${amount}, ${deadline}, n'a pas encore été réglée. Vous la trouverez à nouveau en pièce jointe.`,
        "Pourriez-vous procéder à son règlement ? Si le paiement a été effectué entre-temps, merci de ne pas tenir compte de ce message.",
        "Bien cordialement.",
      ],
    },
    2: {
      subject: `Deuxième relance : facture ${params.number} impayée`,
      heading: "Relance : facture",
      body: [
        hello,
        `Malgré ma précédente relance, la facture ${params.number} d'un montant de ${amount}, ${deadline}, reste impayée à ce jour${daysLate ? ` (${daysLate} jours de retard)` : ""}.`,
        "Je vous remercie de procéder à son règlement sous 8 jours.",
        penalties,
        "Bien cordialement.",
      ],
    },
    3: {
      subject: `Mise en demeure de payer : facture ${params.number}`,
      heading: "Mise en demeure : facture",
      body: [
        hello,
        `Malgré mes relances, la facture ${params.number} d'un montant de ${amount}, ${deadline}, demeure impayée${daysLate ? ` (${daysLate} jours de retard)` : ""}.`,
        `Par la présente, je vous mets en demeure de régler la somme de ${due} sous 8 jours à compter de la réception de ce message. À défaut, je me verrai contraint d'engager une procédure de recouvrement.`,
        penalties,
        "Cordialement.",
      ],
    },
  }[params.level]

  const { subject, body } = resolveEmailDraft(params.draft, {
    subject: variants.subject,
    body: variants.body.join("\n\n"),
  })
  const html = await render(
    InvoiceSendTemplate({ issuerName: params.issuerName, sender: params.sender, invoiceNumber: params.number, docLabel: variants.heading, body })
  )
  return { to: params.contact.email, subject, body, html, attachmentName: `${params.number}.pdf` }
}

/** PDF de la facture avec le XML Factur-X intégré (pièce jointe de l'envoi, export ZIP). */
export async function renderInvoiceFacturX(params: {
  pdfData: PDFInvoiceData
  contact: PDFInvoiceContactInfo
  issuer: PDFInvoiceIssuerInfo
}) {
  const blob = await pdf(
    <InvoicePDFDocument invoice={params.pdfData} contact={params.contact} issuer={params.issuer} />
  ).toBlob()
  const pdfBytes = new Uint8Array(await blob.arrayBuffer())
  const data = facturXData(params.pdfData, params.contact, params.issuer)
  const xml = generateFacturXXml(data)
  const meta = {
    title: `${data.creditNote ? "Avoir" : "Facture"} ${params.pdfData.number}`,
    author: params.issuer.name,
    created: new Date(),
  }
  return { pdf: pdfBytes, xml, warnings: facturXWarnings(data), facturX: () => embedFacturX(pdfBytes, xml, meta) }
}
