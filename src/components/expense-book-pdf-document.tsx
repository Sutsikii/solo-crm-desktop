import { Document, Page, Text, View } from "@react-pdf/renderer"
import type { PDFIssuerInfo } from "@/components/quote-pdf-document"
import { Cell, formatAmount, styles } from "@/components/receipts-book-pdf-document"
import {
  cashTotal,
  categoryLabel,
  documentReference,
  expenseTotal,
  expensesByQuarter,
  missingDetailsText,
  type ExpenseEntry,
} from "@/lib/expenses"
import { paymentMethodLabel } from "@/lib/payment-methods"
import { formatReceiptDate } from "@/lib/receipts-book"

const COLS = { date: "10%", supplier: "18%", reference: "17%", label: "20%", category: "13%", method: "11%", amount: "11%" }

export function ExpenseBookPDFDocument({
  year,
  entries,
  issuer,
  generatedAt,
}: {
  year: number
  entries: ExpenseEntry[]
  issuer: PDFIssuerInfo
  generatedAt: Date
}) {
  const missing = missingDetailsText(entries)
  const address = [issuer.address, [issuer.postalCode, issuer.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")
  return (
    <Document title={`Registre des achats ${year}`} author={issuer.name} language="fr">
      <Page size="A4" orientation="landscape" style={styles.page}>
        <View style={styles.header} fixed>
          <View>
            <Text style={styles.issuerName}>{issuer.name}</Text>
            {issuer.siret && <Text style={styles.muted}>SIRET {issuer.siret}</Text>}
            {address && <Text style={styles.muted}>{address}</Text>}
          </View>
          <View>
            <Text style={styles.title}>REGISTRE DES ACHATS</Text>
            <Text style={styles.subtitle}>Année {year} · du 01/01/{year} au 31/12/{year}</Text>
          </View>
        </View>

        <View style={styles.headRow} fixed>
          <Cell w={COLS.date}>Réglé le</Cell>
          <Cell w={COLS.supplier}>Fournisseur</Cell>
          <Cell w={COLS.reference}>Justificatif</Cell>
          <Cell w={COLS.label}>Nature</Cell>
          <Cell w={COLS.category}>Catégorie</Cell>
          <Cell w={COLS.method}>Règlement</Cell>
          <Cell w={COLS.amount} right>Montant (EUR)</Cell>
        </View>

        {expensesByQuarter(entries).map((q) => (
          <View key={q.quarter}>
            <Text style={styles.quarterTitle} minPresenceAhead={24}>{q.label}</Text>
            {q.entries.length === 0 && <Text style={styles.empty}>Aucun achat.</Text>}
            {q.entries.map((e) => (
              <View key={e.id} style={styles.row} wrap={false}>
                <Cell w={COLS.date}>{formatReceiptDate(e.paidAt)}</Cell>
                <Cell w={COLS.supplier}>{e.supplier}</Cell>
                <Cell w={COLS.reference}>{documentReference(e)}</Cell>
                <Cell w={COLS.label}>{e.label}</Cell>
                <Cell w={COLS.category}>{categoryLabel(e.category)}</Cell>
                <Cell w={COLS.method}>{paymentMethodLabel(e.paymentMethod)}</Cell>
                <Cell w={COLS.amount} right>{formatAmount(e.amount)}</Cell>
              </View>
            ))}
            <View style={styles.subtotal} wrap={false}>
              <Cell w="89%">Total T{q.quarter} {year}</Cell>
              <Cell w={COLS.amount} right>{formatAmount(q.total)}</Cell>
            </View>
          </View>
        ))}

        <View style={styles.total} wrap={false}>
          <Text style={{ width: "89%" }}>
            Total des achats {year} (dont espèces : {formatAmount(cashTotal(entries))})
          </Text>
          <Text style={[{ width: COLS.amount }, styles.right]}>{formatAmount(expenseTotal(entries))}</Text>
        </View>
        {missing && <Text style={styles.warning}>{missing}.</Text>}

        <View style={styles.footer} fixed>
          <Text>
            Montants TTC réglés ; remboursements en négatif. Édité le{" "}
            {new Intl.DateTimeFormat("fr-FR", { dateStyle: "short" }).format(generatedAt)} avec Solo CRM.
          </Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  )
}
