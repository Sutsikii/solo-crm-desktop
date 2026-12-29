// Passage des données d'une facture (celles du PDF) au XML Factur-X, et
// libellés de la nature de l'opération (mention obligatoire depuis 2026).

import type { PDFInvoiceContactInfo, PDFInvoiceData, PDFInvoiceIssuerInfo } from "@/components/invoice-pdf-document"
import type { FacturXInvoiceData, OperationNature } from "./facturx-xml"
import { lineTotal } from "./quantity"
import { showsVatOnDebits, vatMentionText, vatTreatmentOf } from "./vat"

export const OPERATION_NATURES: { value: OperationNature; label: string }[] = [
  { value: "SERVICES", label: "Prestation de services" },
  { value: "GOODS", label: "Livraison de biens" },
  { value: "MIXED", label: "Mixte (biens et services)" },
]

/** Nature par défaut : déduite du type d'activité des paramètres fiscaux. */
export function defaultOperationNature(activityType?: string | null): OperationNature {
  return activityType === "SALES" ? "GOODS" : "SERVICES"
}

export function operationNatureOf(invoice: { operationNature?: string | null }, issuer: { activityType?: string | null }): OperationNature {
  const n = invoice.operationNature
  return n === "GOODS" || n === "SERVICES" || n === "MIXED" ? n : defaultOperationNature(issuer.activityType)
}

export function operationNatureLabel(n: OperationNature): string {
  return n === "MIXED"
    ? "Livraison de biens et prestation de services"
    : (OPERATION_NATURES.find((o) => o.value === n)?.label ?? "Prestation de services")
}

export function contactDisplayName(contact: PDFInvoiceContactInfo): string {
  if (contact.type === "COMPANY" && contact.company) return contact.company
  return contact.firstName && contact.lastName
    ? `${contact.firstName} ${contact.lastName}`
    : (contact.company ?? contact.email ?? "Client")
}

/** Date « AAAA-MM-JJ… » lue en date locale (pas de décalage de fuseau). */
function localDate(value: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value)
}

export function facturXData(
  invoice: PDFInvoiceData,
  contact: PDFInvoiceContactInfo,
  issuer: PDFInvoiceIssuerInfo
): FacturXInvoiceData {
  const b2b = contact.type === "COMPANY"
  const nature = operationNatureOf(invoice, issuer)
  const delivery = invoice.delivery?.address ? invoice.delivery : null
  return {
    number: invoice.number,
    issueDate: localDate(invoice.issuedAt),
    dueDate: invoice.dueDate ? localDate(invoice.dueDate) : undefined,
    seller: {
      name: issuer.name,
      siret: issuer.siret ?? undefined,
      vatNumber: issuer.vatNumber ?? undefined,
      email: issuer.email || undefined,
      address: { line: issuer.address, postalCode: issuer.postalCode, city: issuer.city, country: "FR" },
      iban: issuer.iban ?? undefined,
      bic: issuer.bic ?? undefined,
    },
    buyer: {
      name: contactDisplayName(contact),
      email: contact.email ?? undefined,
      siren: b2b ? (contact.siren ?? undefined) : undefined,
      vatNumber: contact.vatNumber ?? undefined,
      address: { line: contact.address, postalCode: contact.postalCode, city: contact.city, country: contact.country },
    },
    delivery: delivery
      ? { line: delivery.address, postalCode: delivery.postalCode, city: delivery.city, country: delivery.country }
      : undefined,
    lines: invoice.lines.map((l, i) => ({
      id: i + 1,
      description: l.label,
      quantity: l.quantity,
      unitPrice: parseFloat(l.unitPrice) || 0,
      totalPrice: lineTotal(l.unitPrice, l.quantity),
      vatRate: l.vatRate ?? undefined,
    })),
    creditNote: invoice.type === "CREDIT_NOTE",
    deposit: invoice.type === "DEPOSIT",
    precedingInvoice: invoice.creditedInvoice
      ? { number: invoice.creditedInvoice.number, issueDate: localDate(invoice.creditedInvoice.issuedAt) }
      : undefined,
    operationNature: nature,
    b2b,
    vat: {
      treatment: invoice.vatTreatment ?? "FRANCHISE",
      mention: vatMentionText(invoice.vatTreatment ?? "FRANCHISE", invoice.issuedAt, { business: b2b }) ?? undefined,
      onDebits: showsVatOnDebits(invoice.vatTreatment, issuer.vatOnDebits, nature),
    },
  }
}

type RawInvoice = {
  number: string
  type?: string | null
  title: string | null
  issuedAt: string
  dueDate: string | null
  vatMention: boolean | number
  vatTreatment?: string | null
  lines: { label: string; quantity: number; unitPrice: number | string; vatRate?: number | null }[]
  operationNature?: string | null
  deliveryAddress?: string | null
  deliveryPostalCode?: string | null
  deliveryCity?: string | null
  deliveryCountry?: string | null
  creditedInvoice?: { number: string; issuedAt: string } | null
}

/** Facture telle que renvoyée par le backend → données du PDF. */
export function toPdfInvoiceData(inv: RawInvoice): PDFInvoiceData {
  return {
    number: inv.number,
    type: inv.type ?? undefined,
    title: inv.title,
    issuedAt: inv.issuedAt,
    dueDate: inv.dueDate,
    vatTreatment: vatTreatmentOf(inv),
    lines: inv.lines.map((l) => ({ label: l.label, quantity: l.quantity, unitPrice: String(l.unitPrice), vatRate: l.vatRate ?? null })),
    operationNature: inv.operationNature ?? null,
    delivery: inv.deliveryAddress
      ? {
          address: inv.deliveryAddress,
          postalCode: inv.deliveryPostalCode ?? null,
          city: inv.deliveryCity ?? null,
          country: inv.deliveryCountry ?? null,
        }
      : null,
    creditedInvoice: inv.creditedInvoice ?? null,
  }
}

type RawContact = {
  type?: string | null
  firstName: string | null
  lastName: string | null
  company: string | null
  email: string | null
  phone: string | null
  address: string | null
  postalCode?: string | null
  city?: string | null
  country?: string | null
  siren?: string | null
  vatNumber?: string | null
}

export function toPdfContact(c: RawContact): PDFInvoiceContactInfo {
  return {
    firstName: c.firstName,
    lastName: c.lastName,
    company: c.company,
    email: c.email,
    phone: c.phone,
    address: c.address,
    postalCode: c.postalCode ?? null,
    city: c.city ?? null,
    country: c.country ?? null,
    type: c.type ?? undefined,
    siren: c.siren ?? null,
    vatNumber: c.vatNumber ?? null,
  }
}
