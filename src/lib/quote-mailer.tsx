import { pdf } from "@react-pdf/renderer"
import { render } from "@react-email/render"
import { QuotePDFDocument } from "@/components/quote-pdf-document"
import type { PDFQuoteData, PDFContactInfo, PDFIssuerInfo } from "@/components/quote-pdf-document"
import { QuoteSendTemplate } from "@/emails/quote-send"
import { resolveEmailDraft, type EmailDraft } from "@/lib/email-draft"
import { daysLeft } from "@/lib/quote-terms"

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

/** « 1 000,00 € HT », suivi du TTC quand la TVA est facturée. */
function amountText(t: { ht: number; vat: number; ttc: number }) {
  return `${formatCurrency(t.ht)} HT${t.vat ? ` (${formatCurrency(t.ttc)} TTC)` : ""}`
}

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(new Date(iso))
}

type MailContact = { firstName?: string | null; lastName?: string | null; company?: string | null; email: string }

function buyerNameOf(contact: MailContact) {
  return contact.firstName && contact.lastName
    ? `${contact.firstName} ${contact.lastName}`
    : contact.company ?? contact.email
}

/** Rend l'e-mail exactement tel qu'il sera envoyé (utilisé par l'aperçu et l'envoi). */
export async function renderQuoteEmail(params: {
  number: string
  totals: { ht: number; vat: number; ttc: number }
  issuerName: string
  sender?: string
  validUntil?: string | null
  contact: MailContact
  draft?: EmailDraft
}) {
  const defaultBody = [
    `Bonjour ${buyerNameOf(params.contact)},`,
    `Veuillez trouver ci-joint le devis ${params.number} d'un montant de ${amountText(params.totals)}${
      params.validUntil ? `, valable jusqu'au ${formatDate(params.validUntil)}` : ""
    }.`,
    "S'il vous convient, il vous suffit de me le retourner daté et signé, avec la mention « Bon pour accord ».",
    "N'hésitez pas à me contacter pour toute question.",
  ].join("\n\n")

  const { subject, body } = resolveEmailDraft(params.draft, {
    subject: `Devis ${params.number}`,
    body: defaultBody,
  })

  const html = await render(
    QuoteSendTemplate({ issuerName: params.issuerName, sender: params.sender, quoteNumber: params.number, body })
  )
  return {
    to: params.contact.email,
    subject,
    body,
    html,
    attachmentName: `${params.number}.pdf`,
  }
}

/**
 * Relance d'un devis sans réponse : 1 = suivi, 2 = dernière relance avant la
 * fin de validité. Le devis est joint à nouveau.
 */
export async function renderQuoteReminderEmail(params: {
  number: string
  title?: string | null
  issuedAt: string
  totals: { ht: number; vat: number; ttc: number }
  issuerName: string
  sender?: string
  validUntil?: string | null
  level: 1 | 2
  contact: MailContact
  draft?: EmailDraft
  today?: Date
}) {
  const hello = `Bonjour ${buyerNameOf(params.contact)},`
  const subjectOf = params.title ? `${params.number} (${params.title})` : params.number
  const amount = amountText(params.totals)
  const left = params.validUntil ? daysLeft(params.validUntil, params.today) : null
  const validity = params.validUntil
    ? left !== null && left <= 7
      ? `Pour rappel, cette offre est valable jusqu'au ${formatDate(params.validUntil)}${
          left === 0 ? ", c'est-à-dire aujourd'hui" : left === 1 ? ", c'est-à-dire demain" : ""
        }.`
      : `Pour rappel, cette offre est valable jusqu'au ${formatDate(params.validUntil)}.`
    : null

  const variants = {
    1: {
      subject: `Suivi du devis ${subjectOf}`,
      heading: "Suivi : devis",
      body: [
        hello,
        `Je me permets de revenir vers vous au sujet du devis ${params.number} d'un montant de ${amount}, envoyé le ${formatDate(params.issuedAt)}. Vous le trouverez à nouveau en pièce jointe.`,
        "Avez-vous eu le temps d'en prendre connaissance ? Je reste disponible pour en discuter ou l'ajuster si besoin.",
        ...(validity ? [validity] : []),
        "Bien cordialement.",
      ],
    },
    2: {
      subject: `Dernière relance : devis ${subjectOf}`,
      heading: "Relance : devis",
      body: [
        hello,
        `Sans retour de votre part, je me permets une dernière relance concernant le devis ${params.number} d'un montant de ${amount}.`,
        ...(validity ? [validity] : []),
        "Si vous souhaitez donner suite, il vous suffit de me le retourner daté et signé avec la mention « Bon pour accord ». Si votre projet a évolué, n'hésitez pas à me le dire : je pourrai vous proposer un nouveau devis.",
        "Bien cordialement.",
      ],
    },
  }[params.level]

  const { subject, body } = resolveEmailDraft(params.draft, {
    subject: variants.subject,
    body: variants.body.join("\n\n"),
  })
  const html = await render(
    QuoteSendTemplate({ issuerName: params.issuerName, sender: params.sender, quoteNumber: params.number, heading: variants.heading, body })
  )
  return { to: params.contact.email, subject, body, html, attachmentName: `${params.number}.pdf` }
}

/**
 * PDF du devis (pièce jointe des envois et téléchargement). Pas de XML
 * Factur-X : ce format décrit une facture, un logiciel comptable pourrait
 * prendre le devis pour une facture à payer.
 */
export async function renderQuotePdf(params: {
  pdfData: PDFQuoteData
  contact: PDFContactInfo
  issuer: PDFIssuerInfo
}) {
  const blob = await pdf(
    <QuotePDFDocument quote={params.pdfData} contact={params.contact} issuer={params.issuer} />
  ).toBlob()
  return new Uint8Array(await blob.arrayBuffer())
}
