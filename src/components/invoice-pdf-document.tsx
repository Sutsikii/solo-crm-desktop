import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer"
import { lineTotal as lineAmount, formatQuantity } from "@/lib/quantity"
import { PdfTotals } from "@/components/pdf-totals"
import {
  VAT_ON_DEBITS_MENTION,
  foreignCountry,
  formatRate,
  showsVatOnDebits,
  vatMentionText,
  vatTotals,
  type VatTreatment,
} from "@/lib/vat"
import { legalFormLabel } from "@/lib/legal-form"
import { operationNatureLabel, operationNatureOf } from "@/lib/einvoice"
import { PDF_FONT, PDF_FONT_BOLD, registerPdfFonts } from "@/lib/pdf-fonts"

export type PDFInvoiceData = {
  number: string
  /** CREDIT_NOTE : document intitulé « AVOIR », sans coordonnées de règlement. */
  type?: string
  title: string | null
  /** Date d'émission de la facture (issuedAt). */
  issuedAt: string
  dueDate: string | null
  /** Régime de TVA (cf. lib/vat) ; null = document antérieur sans mention. */
  vatTreatment: VatTreatment | null
  lines: {
    label: string
    quantity: number
    unitPrice: string
    /** Taux de TVA en % ; absent hors TVA française. */
    vatRate?: number | null
  }[]
  /** GOODS, SERVICES ou MIXED ; absent = déduite du type d'activité. */
  operationNature?: string | null
  /** Adresse de livraison, si différente de celle du client. */
  delivery?: { address: string | null; postalCode: string | null; city: string | null; country: string | null } | null
  /** Avoir : facture d'origine. */
  creditedInvoice?: { number: string; issuedAt: string } | null
}

export type PDFInvoiceContactInfo = {
  firstName: string | null
  lastName: string | null
  company: string | null
  email: string | null
  phone: string | null
  address: string | null
  postalCode?: string | null
  city?: string | null
  /** Code pays ISO (FR si vide). */
  country?: string | null
  /** COMPANY : client professionnel (SIREN et indemnité de 40 € affichés). */
  type?: string
  siren?: string | null
  vatNumber?: string | null
}

export type PDFInvoiceIssuerInfo = {
  name: string
  email: string
  legalForm?: string | null
  siret?: string | null
  vatNumber?: string | null
  address?: string | null
  postalCode?: string | null
  city?: string | null
  phone?: string | null
  website?: string | null
  iban?: string | null
  bic?: string | null
  bankName?: string | null
  /** Type d'activité (paramètres fiscaux) : nature des opérations facturées. */
  activityType?: string | null
  /** Option pour le paiement de la TVA d'après les débits. */
  vatOnDebits?: boolean | null
}

function IssuerDetail({ value }: { value?: string | null }) {
  if (!value) return null
  return <Text style={styles.issuerDetail}>{value}</Text>
}

function formatCurrency(amount: number) {
  return pdfText(new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)).replace("€", "EUR")
}

/** Espaces insécables remplacées : absentes des polices du PDF. */
function pdfText(s: string) {
  return s.replace(/[\u202f\u00a0]/g, " ")
}

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(new Date(iso))
}

const styles = StyleSheet.create({
  page: {
    fontFamily: PDF_FONT,
    fontSize: 10,
    paddingTop: 48,
    paddingBottom: 64,
    paddingHorizontal: 48,
    color: "#111827",
    backgroundColor: "#ffffff",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 32,
  },
  issuerName: {
    fontSize: 15,
    fontFamily: PDF_FONT_BOLD,
    marginBottom: 3,
    color: "#111827",
  },
  issuerDetail: {
    fontSize: 9,
    color: "#6B7280",
  },
  invoiceLabel: {
    fontSize: 20,
    fontFamily: PDF_FONT_BOLD,
    color: "#111827",
    textAlign: "right",
    letterSpacing: 2,
  },
  invoiceNumber: {
    fontSize: 10,
    fontFamily: PDF_FONT_BOLD,
    textAlign: "right",
    marginTop: 4,
  },
  invoiceDate: {
    fontSize: 9,
    color: "#6B7280",
    textAlign: "right",
    marginTop: 2,
  },
  divider: {
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
    marginBottom: 24,
  },
  sectionLabel: {
    fontSize: 7.5,
    fontFamily: PDF_FONT_BOLD,
    letterSpacing: 1,
    color: "#9CA3AF",
    marginBottom: 5,
  },
  clientName: {
    fontSize: 12,
    fontFamily: PDF_FONT_BOLD,
    marginBottom: 2,
    color: "#111827",
  },
  clientDetail: {
    fontSize: 9,
    color: "#6B7280",
    marginBottom: 1,
  },
  invoiceTitle: {
    fontSize: 13,
    fontFamily: PDF_FONT_BOLD,
    color: "#111827",
    marginTop: 24,
    marginBottom: 20,
  },
  spacer: {
    marginBottom: 20,
  },
  tableHeader: {
    flexDirection: "row",
    backgroundColor: "#F3F4F6",
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderTopWidth: 1,
    borderTopColor: "#E5E7EB",
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  tableRow: {
    flexDirection: "row",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#F3F4F6",
  },
  tableRowEven: {
    backgroundColor: "#F9FAFB",
  },
  thText: {
    fontSize: 8,
    fontFamily: PDF_FONT_BOLD,
    color: "#6B7280",
  },
  tdText: {
    fontSize: 9.5,
    color: "#374151",
  },
  tdBold: {
    fontSize: 9.5,
    fontFamily: PDF_FONT_BOLD,
    color: "#111827",
  },
  colLabel: { flex: 1 },
  colQty: { width: 44, textAlign: "center" },
  colUnit: { width: 82, textAlign: "right" },
  colVat: { width: 48, textAlign: "right" },
  colTotal: { width: 90, textAlign: "right" },
  dueDateBlock: {
    flexDirection: "row",
    justifyContent: "flex-end",
    marginTop: 8,
  },
  dueDateText: {
    fontSize: 9,
    color: "#6B7280",
  },
  ribBlock: {
    marginTop: 20,
    padding: 10,
    backgroundColor: "#F9FAFB",
    borderRadius: 4,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  ribLabel: {
    fontSize: 7.5,
    fontFamily: PDF_FONT_BOLD,
    letterSpacing: 1,
    color: "#9CA3AF",
    marginBottom: 6,
  },
  ribRow: {
    flexDirection: "row",
    marginBottom: 2,
  },
  ribKey: {
    fontSize: 8.5,
    fontFamily: PDF_FONT_BOLD,
    color: "#374151",
    width: 80,
  },
  ribValue: {
    fontSize: 8.5,
    color: "#374151",
    flex: 1,
  },
  terms: {
    marginTop: 16,
  },
  termsText: {
    fontSize: 7.5,
    color: "#6B7280",
    marginBottom: 2,
    lineHeight: 1.35,
  },
  vatMention: {
    marginTop: 10,
    fontSize: 8,
    color: "#6B7280",
    fontStyle: "italic",
  },
  footer: {
    position: "absolute",
    bottom: 28,
    left: 48,
    right: 48,
    borderTopWidth: 1,
    borderTopColor: "#E5E7EB",
    paddingTop: 8,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  footerText: {
    fontSize: 8,
    color: "#9CA3AF",
  },
})

export function InvoicePDFDocument({
  invoice,
  contact,
  issuer,
}: {
  invoice: PDFInvoiceData
  contact: PDFInvoiceContactInfo
  issuer: PDFInvoiceIssuerInfo
}) {
  const contactName =
    contact.firstName && contact.lastName
      ? `${contact.firstName} ${contact.lastName}`
      : contact.company ?? ""

  const hasContactCompany = contact.company && (contact.firstName || contact.lastName)

  const taxed = invoice.vatTreatment === "DOMESTIC"
  const totals = vatTotals(invoice.lines)
  const isCreditNote = invoice.type === "CREDIT_NOTE"
  const isCompany = contact.type === "COMPANY"
  const nature = operationNatureOf(invoice, issuer)
  const operationNature = operationNatureLabel(nature)
  const vatMention = vatMentionText(invoice.vatTreatment, invoice.issuedAt, { business: isCompany })
  const contactCity = [contact.postalCode, contact.city].filter(Boolean).join(" ")
  const contactCountry = foreignCountry(contact.country)
  const delivery = invoice.delivery?.address ? invoice.delivery : null
  registerPdfFonts()

  return (
    // PDF/A-3b : exigé pour une facture Factur-X (polices incorporées, profil de couleur).
    <Document
      title={`${isCreditNote ? "Avoir" : "Facture"} ${invoice.number}`}
      author={issuer.name}
      creator="Solo CRM"
      producer="Solo CRM"
      language="fr-FR"
      conformance="PDF/A-3b"
    >
      <Page size="A4" style={styles.page}>
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.issuerName}>{issuer.name}</Text>
            <IssuerDetail value={legalFormLabel(issuer.legalForm)} />
            <IssuerDetail value={issuer.address} />
            <IssuerDetail
              value={
                issuer.postalCode || issuer.city
                  ? [issuer.postalCode, issuer.city].filter(Boolean).join(" ")
                  : null
              }
            />
            <IssuerDetail value={issuer.phone} />
            <IssuerDetail value={issuer.email} />
            <IssuerDetail value={issuer.website} />
            <IssuerDetail value={issuer.siret ? `SIRET : ${issuer.siret}` : null} />
            <IssuerDetail value={issuer.vatNumber ? `TVA : ${issuer.vatNumber}` : null} />
          </View>
          <View>
            <Text style={styles.invoiceLabel}>{isCreditNote ? "AVOIR" : "FACTURE"}</Text>
            <Text style={styles.invoiceNumber}>{invoice.number}</Text>
            <Text style={styles.invoiceDate}>Émise le {formatDate(invoice.issuedAt)}</Text>
            {invoice.dueDate && (
              <Text style={styles.invoiceDate}>
                Échéance : {formatDate(invoice.dueDate)}
              </Text>
            )}
          </View>
        </View>

        <View style={styles.divider} />

        {/* Client */}
        <View>
          <Text style={styles.sectionLabel}>CLIENT</Text>
          {contactName ? <Text style={styles.clientName}>{contactName}</Text> : null}
          {hasContactCompany ? <Text style={styles.clientDetail}>{contact.company}</Text> : null}
          {contact.email ? <Text style={styles.clientDetail}>{contact.email}</Text> : null}
          {contact.phone ? <Text style={styles.clientDetail}>{contact.phone}</Text> : null}
          {contact.address ? <Text style={styles.clientDetail}>{contact.address}</Text> : null}
          {contactCity ? <Text style={styles.clientDetail}>{contactCity}</Text> : null}
          {contactCountry ? <Text style={styles.clientDetail}>{contactCountry}</Text> : null}
          {isCompany && contact.siren ? <Text style={styles.clientDetail}>SIREN : {contact.siren}</Text> : null}
          {contact.vatNumber ? <Text style={styles.clientDetail}>TVA : {contact.vatNumber}</Text> : null}
          {delivery ? (
            <Text style={styles.clientDetail}>
              Livraison : {[delivery.address, [delivery.postalCode, delivery.city].filter(Boolean).join(" "), foreignCountry(delivery.country)].filter(Boolean).join(", ")}
            </Text>
          ) : null}
        </View>

        {/* Invoice subject */}
        {invoice.title ? (
          <Text style={styles.invoiceTitle}>Objet : {invoice.title}</Text>
        ) : (
          <View style={styles.spacer} />
        )}

        {/* Table */}
        <View style={styles.tableHeader}>
          <Text style={[styles.thText, styles.colLabel]}>Désignation</Text>
          <Text style={[styles.thText, styles.colQty]}>Qté</Text>
          <Text style={[styles.thText, styles.colUnit]}>Prix unit. HT</Text>
          {taxed && <Text style={[styles.thText, styles.colVat]}>TVA</Text>}
          <Text style={[styles.thText, styles.colTotal]}>Total HT</Text>
        </View>
        {invoice.lines.map((line, i) => {
          const lineTotal = lineAmount(line.unitPrice, line.quantity)
          return (
            <View key={i} style={[styles.tableRow, i % 2 === 1 ? styles.tableRowEven : {}]}>
              <Text style={[styles.tdText, styles.colLabel]}>{line.label}</Text>
              <Text style={[styles.tdText, styles.colQty]}>{formatQuantity(line.quantity)}</Text>
              <Text style={[styles.tdText, styles.colUnit]}>{formatCurrency(parseFloat(line.unitPrice))}</Text>
              {taxed && <Text style={[styles.tdText, styles.colVat]}>{pdfText(formatRate(line.vatRate ?? 0))}</Text>}
              <Text style={[styles.tdBold, styles.colTotal]}>{formatCurrency(lineTotal)}</Text>
            </View>
          )
        })}

        {/* Total */}
        <PdfTotals totals={totals} taxed={taxed} boldFont={PDF_FONT_BOLD} formatCurrency={formatCurrency} />

        {/* TVA mention */}
        {vatMention && <Text style={styles.vatMention}>{vatMention}</Text>}
        {showsVatOnDebits(invoice.vatTreatment, issuer.vatOnDebits, nature) && (
          <Text style={styles.vatMention}>{VAT_ON_DEBITS_MENTION}</Text>
        )}

        {/* Mentions obligatoires : nature des opérations, conditions de règlement,
            pénalités de retard et indemnité forfaitaire (art. L441-9 et L441-10 du Code de commerce). */}
        <View style={styles.terms}>
          <Text style={styles.ribLabel}>{isCreditNote ? "MENTIONS" : "CONDITIONS DE RÈGLEMENT"}</Text>
          <Text style={styles.termsText}>Nature de l&apos;opération : {operationNature}</Text>
          {isCreditNote && invoice.creditedInvoice && (
            <Text style={styles.termsText}>
              Avoir sur la facture {invoice.creditedInvoice.number} du {formatDate(invoice.creditedInvoice.issuedAt)}.
            </Text>
          )}
          {!isCreditNote && (
            <>
              <Text style={styles.termsText}>
                {invoice.dueDate
                  ? `Paiement au plus tard le ${formatDate(invoice.dueDate)}.`
                  : "Paiement à réception de la facture."}{" "}
                Pas d&apos;escompte pour paiement anticipé.
              </Text>
              <Text style={styles.termsText}>
                En cas de retard de paiement, des pénalités sont exigibles au taux de trois fois le taux
                d&apos;intérêt légal (art. L441-10 du Code de commerce).
              </Text>
              {isCompany && (
                <Text style={styles.termsText}>
                  Indemnité forfaitaire pour frais de recouvrement due au créancier en cas de retard : 40 EUR
                  (art. D441-5 du Code de commerce).
                </Text>
              )}
            </>
          )}
        </View>

        {/* RIB */}
        {issuer.iban && !isCreditNote && (
          <View style={styles.ribBlock}>
            <Text style={styles.ribLabel}>RÈGLEMENT PAR VIREMENT</Text>
            {issuer.bankName && (
              <View style={styles.ribRow}>
                <Text style={styles.ribKey}>Banque</Text>
                <Text style={styles.ribValue}>{issuer.bankName}</Text>
              </View>
            )}
            <View style={styles.ribRow}>
              <Text style={styles.ribKey}>IBAN</Text>
              <Text style={styles.ribValue}>{issuer.iban}</Text>
            </View>
            {issuer.bic && (
              <View style={styles.ribRow}>
                <Text style={styles.ribKey}>BIC</Text>
                <Text style={styles.ribValue}>{issuer.bic}</Text>
              </View>
            )}
          </View>
        )}

        {/* Footer */}
        <View style={styles.footer} fixed>
          <Text style={styles.footerText}>{issuer.name}</Text>
          <Text
            style={styles.footerText}
            render={({ pageNumber, totalPages }) => `Page ${pageNumber} / ${totalPages}`}
          />
        </View>
      </Page>
    </Document>
  )
}
