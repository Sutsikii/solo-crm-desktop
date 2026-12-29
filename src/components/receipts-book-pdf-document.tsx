import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer"
import type { PDFIssuerInfo } from "@/components/quote-pdf-document"
import { paymentMethodLabel } from "@/lib/payment-methods"
import {
  formatReceiptDate,
  groupByQuarter,
  receiptNature,
  unknownMethodCount,
  hasVat,
  yearTotal,
  yearVat,
  type ReceiptEntry,
} from "@/lib/receipts-book"

export function formatAmount(amount: number) {
  return new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format(amount)
    .replace(/\u202f/g, " ")
    .replace(/\u00a0/g, " ")
}

const COLS = { date: "11%", number: "15%", client: "20%", nature: "31%", method: "12%", amount: "11%" }
/** Avec TVA : deux colonnes de plus, prises sur les autres. */
const VAT_COLS = { date: "9%", number: "14%", client: "17%", nature: "20%", method: "10%", amount: "10%" }

/** Mise en page commune au livre des recettes et au registre des achats. */
export const styles = StyleSheet.create({
  page: { fontFamily: "Helvetica", fontSize: 8.5, paddingTop: 36, paddingBottom: 48, paddingHorizontal: 36, color: "#111827" },
  header: { flexDirection: "row", justifyContent: "space-between", marginBottom: 18 },
  issuerName: { fontSize: 12, fontFamily: "Helvetica-Bold", marginBottom: 2 },
  muted: { color: "#6B7280", fontSize: 8 },
  title: { fontSize: 16, fontFamily: "Helvetica-Bold", textAlign: "right", letterSpacing: 1 },
  subtitle: { fontSize: 10, textAlign: "right", marginTop: 2 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: "#E5E7EB", paddingVertical: 3.5 },
  headRow: { flexDirection: "row", backgroundColor: "#F3F4F6", paddingVertical: 4, fontFamily: "Helvetica-Bold" },
  quarterTitle: { fontFamily: "Helvetica-Bold", fontSize: 9.5, marginTop: 12, marginBottom: 3 },
  subtotal: { flexDirection: "row", paddingVertical: 4, fontFamily: "Helvetica-Bold", borderTopWidth: 1, borderTopColor: "#111827" },
  total: { flexDirection: "row", marginTop: 16, paddingVertical: 6, paddingHorizontal: 4, backgroundColor: "#111827", color: "#ffffff", fontFamily: "Helvetica-Bold", fontSize: 10 },
  cell: { paddingHorizontal: 3 },
  right: { textAlign: "right" },
  empty: { color: "#9CA3AF", fontStyle: "italic", paddingVertical: 4, paddingHorizontal: 3 },
  warning: { marginTop: 10, color: "#B45309", fontSize: 8 },
  footer: { position: "absolute", bottom: 24, left: 36, right: 36, flexDirection: "row", justifyContent: "space-between", color: "#9CA3AF", fontSize: 7.5 },
})

export function Cell({ w, children, right }: { w: string; children: React.ReactNode; right?: boolean }) {
  return <Text style={[styles.cell, { width: w }, right ? styles.right : {}]}>{children}</Text>
}

export function ReceiptsBookPDFDocument({
  year,
  entries,
  issuer,
  generatedAt,
}: {
  year: number
  entries: ReceiptEntry[]
  issuer: PDFIssuerInfo
  generatedAt: Date
}) {
  const withVat = hasVat(entries)
  const cols = withVat ? VAT_COLS : COLS
  const labelWidth = withVat ? "70%" : "89%"
  const quarters = groupByQuarter(entries)
  const unknown = unknownMethodCount(entries)
  const address = [issuer.address, [issuer.postalCode, issuer.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")
  return (
    <Document title={`Livre des recettes ${year}`} author={issuer.name} language="fr">
      <Page size="A4" orientation="landscape" style={styles.page}>
        <View style={styles.header} fixed>
          <View>
            <Text style={styles.issuerName}>{issuer.name}</Text>
            {issuer.siret && <Text style={styles.muted}>SIRET {issuer.siret}</Text>}
            {address && <Text style={styles.muted}>{address}</Text>}
          </View>
          <View>
            <Text style={styles.title}>LIVRE DES RECETTES</Text>
            <Text style={styles.subtitle}>Année {year} · du 01/01/{year} au 31/12/{year}</Text>
          </View>
        </View>

        <View style={styles.headRow} fixed>
          <Cell w={cols.date}>Encaissé le</Cell>
          <Cell w={cols.number}>N° de pièce</Cell>
          <Cell w={cols.client}>Client</Cell>
          <Cell w={cols.nature}>Nature</Cell>
          <Cell w={cols.method}>Règlement</Cell>
          <Cell w={cols.amount} right>{withVat ? "HT (EUR)" : "Montant (EUR)"}</Cell>
          {withVat && <Cell w={cols.amount} right>TVA</Cell>}
          {withVat && <Cell w={cols.amount} right>TTC</Cell>}
        </View>

        {quarters.map((q) => (
          <View key={q.quarter}>
            <Text style={styles.quarterTitle} minPresenceAhead={24}>{q.label}</Text>
            {q.entries.length === 0 && <Text style={styles.empty}>Aucun encaissement.</Text>}
            {q.entries.map((e) => (
              <View key={e.id} style={styles.row} wrap={false}>
                <Cell w={cols.date}>{formatReceiptDate(e.paidAt)}</Cell>
                <Cell w={cols.number}>{e.number ?? (e.external ? "Hors CRM" : "")}</Cell>
                <Cell w={cols.client}>{e.client ?? ""}</Cell>
                <Cell w={cols.nature}>{receiptNature(e)}</Cell>
                <Cell w={cols.method}>{paymentMethodLabel(e.paymentMethod)}</Cell>
                <Cell w={cols.amount} right>{formatAmount(e.amount)}</Cell>
                {withVat && <Cell w={cols.amount} right>{formatAmount(e.vat ?? 0)}</Cell>}
                {withVat && <Cell w={cols.amount} right>{formatAmount(e.amount + (e.vat ?? 0))}</Cell>}
              </View>
            ))}
            <View style={styles.subtotal} wrap={false}>
              <Cell w={labelWidth}>Total T{q.quarter} {year}</Cell>
              <Cell w={cols.amount} right>{formatAmount(q.total)}</Cell>
              {withVat && <Cell w={cols.amount} right>{formatAmount(q.vat)}</Cell>}
              {withVat && <Cell w={cols.amount} right>{formatAmount(q.total + q.vat)}</Cell>}
            </View>
          </View>
        ))}

        <View style={styles.total} wrap={false}>
          <Text style={{ width: labelWidth }}>Total des recettes {year}</Text>
          <Text style={[{ width: cols.amount }, styles.right]}>{formatAmount(yearTotal(entries))}</Text>
          {withVat && <Text style={[{ width: cols.amount }, styles.right]}>{formatAmount(yearVat(entries))}</Text>}
          {withVat && (
            <Text style={[{ width: cols.amount }, styles.right]}>{formatAmount(yearTotal(entries) + yearVat(entries))}</Text>
          )}
        </View>
        {unknown > 0 && (
          <Text style={styles.warning}>
            {unknown} encaissement{unknown > 1 ? "s" : ""} sans mode de règlement renseigné.
          </Text>
        )}

        <View style={styles.footer} fixed>
          <Text>
            Sommes encaissées ; avoirs remboursés en négatif. Édité le{" "}
            {new Intl.DateTimeFormat("fr-FR", { dateStyle: "short" }).format(generatedAt)} avec Solo CRM.
          </Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  )
}
