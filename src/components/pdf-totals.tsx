// Bloc des totaux des PDF de devis et de factures : total HT seul, ou HT, TVA
// par taux et TTC. La police est passée en paramètre (Helvetica pour les devis,
// police incorporée pour les factures PDF/A-3).
import { StyleSheet, Text, View } from "@react-pdf/renderer"
import { formatRate, type VatTotals } from "@/lib/vat"

const styles = StyleSheet.create({
  block: { alignItems: "flex-end", marginTop: 14 },
  row: { width: 220, flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 14, paddingBottom: 5 },
  rowText: { fontSize: 9.5, color: "#374151" },
  total: {
    width: 220,
    marginTop: 2,
    backgroundColor: "#111827",
    borderRadius: 4,
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  totalText: { fontSize: 10, color: "#ffffff" },
})

export function PdfTotals({
  totals,
  taxed,
  boldFont,
  formatCurrency,
}: {
  totals: VatTotals
  taxed: boolean
  boldFont: string
  formatCurrency: (n: number) => string
}) {
  const bold = [styles.totalText, { fontFamily: boldFont }]
  const several = totals.parts.length > 1
  const rows: [string, number][] = taxed
    ? [
        ["Total HT", totals.ht],
        ...totals.parts.map((p): [string, number] => [
          `TVA ${formatRate(p.rate)}${several ? ` sur ${formatCurrency(p.base)}` : ""}`.replace(/[\u202f\u00a0]/g, " "),
          p.vat,
        ]),
      ]
    : []
  return (
    <View style={styles.block} wrap={false}>
      {rows.map(([label, amount]) => (
        <View key={label} style={styles.row}>
          <Text style={styles.rowText}>{label}</Text>
          <Text style={styles.rowText}>{formatCurrency(amount)}</Text>
        </View>
      ))}
      <View style={styles.total}>
        <Text style={bold}>{taxed ? "Total TTC" : "Total HT"}</Text>
        <Text style={bold}>{formatCurrency(taxed ? totals.ttc : totals.ht)}</Text>
      </View>
    </View>
  )
}
