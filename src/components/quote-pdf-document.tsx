import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer"
import { lineTotal as lineAmount, formatQuantity } from "@/lib/quantity"
import { PdfTotals } from "@/components/pdf-totals"
import {
  foreignCountry,
  formatRate,
  vatMentionText,
  vatTotals,
  type VatTreatment,
} from "@/lib/vat"
import { legalFormLabel } from "@/lib/legal-form"

export type PDFQuoteData = {
  number: string
  title: string | null
  createdAt: string
  /** TJM HT : renseigné, les quantités sont des jours (colonnes « Jours » / « TJM HT »). */
  dailyRate?: string | null
  /** Date limite de l'offre (mention « Devis valable jusqu'au … »). */
  validUntil?: string | null
  /** Régime de TVA (cf. lib/vat) ; null = document antérieur sans mention. */
  vatTreatment: VatTreatment | null
  paymentTerms?: string | null
  executionDelay?: string | null
  /** Conditions particulières (assurance, frais de déplacement…). */
  notes?: string | null
  lines: {
    label: string
    quantity: number
    unitPrice: string
    /** Taux de TVA en % ; absent hors TVA française. */
    vatRate?: number | null
  }[]
}

export type PDFContactInfo = {
  firstName: string | null
  lastName: string | null
  company: string | null
  email: string | null
  phone: string | null
  address: string | null
  postalCode?: string | null
  city?: string | null
  country?: string | null
  /** COMPANY : client professionnel (SIREN affiché). */
  type?: string
  siren?: string | null
  vatNumber?: string | null
}

export type PDFIssuerInfo = {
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
  /** Type d'activité (paramètres fiscaux) : nature de l'opération. */
  activityType?: string | null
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
    fontFamily: "Helvetica",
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
    fontFamily: "Helvetica-Bold",
    marginBottom: 3,
    color: "#111827",
  },
  issuerDetail: {
    fontSize: 9,
    color: "#6B7280",
  },
  quoteLabel: {
    fontSize: 20,
    fontFamily: "Helvetica-Bold",
    color: "#111827",
    textAlign: "right",
    letterSpacing: 2,
  },
  quoteNumber: {
    fontSize: 10,
    fontFamily: "Helvetica-Bold",
    textAlign: "right",
    marginTop: 4,
  },
  quoteDate: {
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
    fontFamily: "Helvetica-Bold",
    letterSpacing: 1,
    color: "#9CA3AF",
    marginBottom: 5,
  },
  clientName: {
    fontSize: 12,
    fontFamily: "Helvetica-Bold",
    marginBottom: 2,
    color: "#111827",
  },
  clientDetail: {
    fontSize: 9,
    color: "#6B7280",
    marginBottom: 1,
  },
  quoteTitle: {
    fontSize: 13,
    fontFamily: "Helvetica-Bold",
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
    fontFamily: "Helvetica-Bold",
    color: "#6B7280",
  },
  tdText: {
    fontSize: 9.5,
    color: "#374151",
  },
  tdBold: {
    fontSize: 9.5,
    fontFamily: "Helvetica-Bold",
    color: "#111827",
  },
  colLabel: { flex: 1 },
  colQty: { width: 44, textAlign: "center" },
  colUnit: { width: 82, textAlign: "right" },
  colVat: { width: 48, textAlign: "right" },
  colTotal: { width: 90, textAlign: "right" },
  rateNote: {
    fontSize: 9,
    color: "#6B7280",
    textAlign: "right",
    marginTop: 6,
  },
  vatMention: {
    marginTop: 10,
    fontSize: 8,
    color: "#6B7280",
    fontStyle: "italic",
  },
  terms: {
    marginTop: 18,
  },
  termsLabel: {
    fontSize: 7.5,
    fontFamily: "Helvetica-Bold",
    letterSpacing: 1,
    color: "#9CA3AF",
    marginBottom: 5,
  },
  termsRow: {
    flexDirection: "row",
    marginBottom: 2.5,
  },
  termsKey: {
    width: 120,
    fontSize: 8,
    color: "#9CA3AF",
  },
  termsValue: {
    flex: 1,
    fontSize: 8,
    color: "#374151",
    lineHeight: 1.35,
  },
  signature: {
    marginTop: 22,
    flexDirection: "row",
    justifyContent: "flex-end",
  },
  signatureBox: {
    width: 250,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 4,
    padding: 10,
    height: 110,
  },
  signatureTitle: {
    fontSize: 8,
    fontFamily: "Helvetica-Bold",
    letterSpacing: 1,
    color: "#111827",
    marginBottom: 4,
  },
  signatureHint: {
    fontSize: 7.5,
    color: "#6B7280",
    lineHeight: 1.35,
  },
  signatureDate: {
    fontSize: 8,
    color: "#374151",
    marginTop: 8,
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

export function QuotePDFDocument({
  quote,
  contact,
  issuer,
}: {
  quote: PDFQuoteData
  contact: PDFContactInfo
  issuer: PDFIssuerInfo
}) {
  const contactName =
    contact.firstName && contact.lastName
      ? `${contact.firstName} ${contact.lastName}`
      : contact.company ?? ""

  const hasContactCompany = contact.company && (contact.firstName || contact.lastName)

  const taxed = quote.vatTreatment === "DOMESTIC"
  const totals = vatTotals(quote.lines)

  const dailyRate = quote.dailyRate ? parseFloat(quote.dailyRate) : null
  const totalDays = quote.lines.reduce((sum, l) => sum + l.quantity, 0)
  const isCompany = contact.type === "COMPANY"
  const contactCountry = foreignCountry(contact.country)
  const vatMention = vatMentionText(quote.vatTreatment, quote.createdAt, { business: isCompany })
  const operationNature = issuer.activityType === "SALES" ? "Vente de marchandises" : "Prestation de services"
  const cityLine = [issuer.postalCode, issuer.city].filter(Boolean).join(" ")
  const terms: [string, string][] = [
    ...(quote.validUntil ? [["Validité de l'offre", `Jusqu'au ${formatDate(quote.validUntil)}`] as [string, string]] : []),
    ["Nature de l'opération", operationNature],
    ...(quote.executionDelay ? [["Délai d'exécution", quote.executionDelay] as [string, string]] : []),
    ...(quote.paymentTerms ? [["Conditions de paiement", quote.paymentTerms] as [string, string]] : []),
    ...(quote.notes ? [["Conditions particulières", quote.notes] as [string, string]] : []),
    ["Coût du devis", "Devis gratuit"],
  ]

  return (
    <Document title={`Devis ${quote.number}`}>
      <Page size="A4" style={styles.page}>
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.issuerName}>{issuer.name}</Text>
            <IssuerDetail value={legalFormLabel(issuer.legalForm)} />
            <IssuerDetail value={issuer.address} />
            <IssuerDetail value={cityLine || null} />
            <IssuerDetail value={issuer.phone} />
            <IssuerDetail value={issuer.email} />
            <IssuerDetail value={issuer.website} />
            <IssuerDetail value={issuer.siret ? `SIRET : ${issuer.siret}` : null} />
            <IssuerDetail value={issuer.vatNumber ? `TVA : ${issuer.vatNumber}` : null} />
          </View>
          <View>
            <Text style={styles.quoteLabel}>DEVIS</Text>
            <Text style={styles.quoteNumber}>{quote.number}</Text>
            <Text style={styles.quoteDate}>Émis le {formatDate(quote.createdAt)}</Text>
            {quote.validUntil ? (
              <Text style={styles.quoteDate}>Valable jusqu&apos;au {formatDate(quote.validUntil)}</Text>
            ) : null}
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
          {contact.postalCode || contact.city ? (
            <Text style={styles.clientDetail}>{[contact.postalCode, contact.city].filter(Boolean).join(" ")}</Text>
          ) : null}
          {contactCountry ? <Text style={styles.clientDetail}>{contactCountry}</Text> : null}
          {isCompany && contact.siren ? <Text style={styles.clientDetail}>SIREN : {contact.siren}</Text> : null}
          {contact.vatNumber ? <Text style={styles.clientDetail}>TVA : {contact.vatNumber}</Text> : null}
        </View>

        {/* Quote subject */}
        {quote.title ? (
          <Text style={styles.quoteTitle}>Objet : {quote.title}</Text>
        ) : (
          <View style={styles.spacer} />
        )}

        {/* Table */}
        <View style={styles.tableHeader}>
          <Text style={[styles.thText, styles.colLabel]}>Désignation</Text>
          <Text style={[styles.thText, styles.colQty]}>{dailyRate ? "Jours" : "Qté"}</Text>
          <Text style={[styles.thText, styles.colUnit]}>{dailyRate ? "TJM HT" : "Prix unit. HT"}</Text>
          {taxed && <Text style={[styles.thText, styles.colVat]}>TVA</Text>}
          <Text style={[styles.thText, styles.colTotal]}>Total HT</Text>
        </View>
        {quote.lines.map((line, i) => {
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
        <PdfTotals totals={totals} taxed={taxed} boldFont={"Helvetica-Bold"} formatCurrency={formatCurrency} />
        {dailyRate ? (
          <Text style={styles.rateNote}>
            Soit {formatQuantity(totalDays)} jour{totalDays >= 2 ? "s" : ""} à {formatCurrency(dailyRate)} HT par jour
          </Text>
        ) : null}

        {vatMention ? <Text style={styles.vatMention}>{vatMention}</Text> : null}

        {/* Mentions de l'offre : validité, nature, délai, paiement, conditions. */}
        <View style={styles.terms} wrap={false}>
          <Text style={styles.termsLabel}>CONDITIONS DE L&apos;OFFRE</Text>
          {terms.map(([key, value]) => (
            <View key={key} style={styles.termsRow}>
              <Text style={styles.termsKey}>{key}</Text>
              <Text style={styles.termsValue}>{value}</Text>
            </View>
          ))}
        </View>

        {/* Acceptation : date, signature et mention manuscrite du client. */}
        <View style={styles.signature} wrap={false}>
          <View style={styles.signatureBox}>
            <Text style={styles.signatureTitle}>BON POUR ACCORD</Text>
            <Text style={styles.signatureHint}>
              Date, signature du client et mention manuscrite « Bon pour accord »
            </Text>
            <Text style={styles.signatureDate}>Le : ____ / ____ / ________</Text>
          </View>
        </View>

        {/* Footer */}
        <View style={styles.footer} fixed>
          <Text style={styles.footerText}>
            {[issuer.name, issuer.siret ? `SIRET ${issuer.siret}` : null].filter(Boolean).join(" · ")}
          </Text>
          <Text
            style={styles.footerText}
            render={({ pageNumber, totalPages }) => `Page ${pageNumber} / ${totalPages}`}
          />
        </View>
      </Page>
    </Document>
  )
}
