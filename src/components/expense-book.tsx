import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle, ChevronLeft, ChevronRight, Copy, Download, FileDown, FileUp, Loader2, Paperclip, Pencil, Plus } from "lucide-react"
import type { ExpenseBook as ExpenseBookData } from "@/app/actions/expenses"
import {
  ExpenseDialog,
  ExpenseDocumentDialog,
  ImportExpensesDialog,
  type ExpenseTarget,
} from "@/components/expense-dialogs"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { downloadCsv } from "@/lib/export-csv"
import {
  cashTotal,
  categoryLabel,
  expenseBookCsvRows,
  expenseTotal,
  expensesByCategory,
  expensesByQuarter,
  missingDetailsText,
  type ExpenseEntry,
} from "@/lib/expenses"
import { paymentMethodLabel } from "@/lib/payment-methods"
import { formatReceiptDate } from "@/lib/receipts-book"

const COLUMNS = 8

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

function Stat({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <Card className={`gap-1 py-4 ${strong ? "bg-foreground text-background" : ""}`}>
      <CardHeader className="px-4">
        <CardTitle className={`text-xs font-normal ${strong ? "opacity-70" : "text-muted-foreground"}`}>{label}</CardTitle>
      </CardHeader>
      <CardContent className="px-4 text-lg font-medium tabular-nums">{children}</CardContent>
    </Card>
  )
}

export function ExpenseBook({ book }: { book: ExpenseBookData }) {
  const { year, entries, issuer, suppliers, receiptsTotal } = book
  const router = useRouter()
  const [, startTransition] = useTransition()
  const [target, setTarget] = useState<ExpenseTarget | null>(null)
  const [viewing, setViewing] = useState<ExpenseEntry | null>(null)
  const [importing, setImporting] = useState(false)
  const [exportingPdf, setExportingPdf] = useState(false)
  const quarters = expensesByQuarter(entries)
  const categories = expensesByCategory(entries)
  const total = expenseTotal(entries)
  const cash = cashTotal(entries)
  const missing = missingDetailsText(entries)
  const years = Array.from(new Set([...book.years, year])).sort((a, b) => b - a)
  const idx = years.indexOf(year)
  const older = years[idx + 1] as number | undefined
  const newer = idx > 0 ? years[idx - 1] : undefined
  const goToYear = (y: number) => startTransition(() => router.push(`/dashboard/administratif/depenses?year=${y}`))

  async function handlePdf() {
    setExportingPdf(true)
    try {
      const { renderExpenseBookPdf } = await import("@/lib/expense-book-pdf")
      const bytes = await renderExpenseBookPdf({ year, entries, issuer })
      const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }))
      const a = document.createElement("a")
      a.href = url
      a.download = `registre-des-achats-${year}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } finally {
      setExportingPdf(false)
    }
  }

  return (
    <div className="space-y-6">
      <ExpenseDialog
        target={target}
        year={year}
        suppliers={suppliers}
        onOpenChange={(v) => { if (!v) setTarget(null) }}
      />
      <ExpenseDocumentDialog entry={viewing} onOpenChange={(v) => { if (!v) setViewing(null) }} />
      <ImportExpensesDialog
        open={importing}
        onOpenChange={setImporting}
        onImported={(ys) => { if (ys.length && !ys.includes(year)) goToYear(Math.max(...ys)) }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-light tracking-tight">Dépenses</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Achats professionnels payés en {year}. L'export forme le registre des achats.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            disabled={older === undefined}
            aria-label="Année précédente"
            onClick={() => older !== undefined && goToYear(older)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Select value={String(year)} onValueChange={(v) => goToYear(Number(v))}>
            <SelectTrigger className="w-24" aria-label="Année">
              <SelectValue>{year}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {years.map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="icon"
            disabled={newer === undefined}
            aria-label="Année suivante"
            onClick={() => newer !== undefined && goToYear(newer)}
          >
            <ChevronRight className="size-4" />
          </Button>
          <Button variant="outline" size="sm" className="ml-2" onClick={() => setImporting(true)} title="Importer des dépenses depuis un CSV">
            <FileUp className="size-4" />
            Importer
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadCsv(`registre-des-achats-${year}.csv`, expenseBookCsvRows(entries, year), ";")}
          >
            <Download className="size-4" />
            CSV
          </Button>
          <Button variant="outline" size="sm" onClick={handlePdf} disabled={exportingPdf}>
            {exportingPdf ? <Loader2 className="size-4 animate-spin" /> : <FileDown className="size-4" />}
            PDF
          </Button>
          <Button size="sm" onClick={() => setTarget({ mode: "new" })}>
            <Plus className="size-4" />
            Dépense
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label={`Dépenses ${year}`} strong>{formatCurrency(total)}</Stat>
        <Stat label={`Recettes ${year}`}>{formatCurrency(receiptsTotal)}</Stat>
        <Stat label="Recettes moins dépenses, avant cotisations et impôts">{formatCurrency(receiptsTotal - total)}</Stat>
      </div>

      {categories.length > 0 && (
        <dl className="flex flex-wrap gap-x-6 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm">
          {categories.map((c) => (
            <div key={c.category} className="flex items-baseline gap-2">
              <dt className="text-muted-foreground">{c.label}</dt>
              <dd className="font-medium tabular-nums">{formatCurrency(c.total)}</dd>
            </div>
          ))}
        </dl>
      )}

      {missing && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{missing}. Complétez avec le crayon : le registre des achats demande ces informations.</span>
        </div>
      )}

      <div className="bg-card overflow-hidden rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Réglée le</TableHead>
              <TableHead>Fournisseur</TableHead>
              <TableHead>Nature</TableHead>
              <TableHead>Catégorie</TableHead>
              <TableHead>Règlement</TableHead>
              <TableHead>Justificatif</TableHead>
              <TableHead className="text-right">Montant TTC</TableHead>
              <TableHead className="w-20" />
            </TableRow>
          </TableHeader>
          {entries.length === 0 && (
            <TableBody>
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={COLUMNS} className="py-10 text-center text-sm text-muted-foreground">
                  Aucune dépense en {year}. Ajoutez-en une ou importez un CSV.
                </TableCell>
              </TableRow>
            </TableBody>
          )}
          {quarters.filter((q) => q.entries.length > 0).map((q) => (
            <TableBody key={q.quarter}>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableCell colSpan={COLUMNS} className="py-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {q.label}
                </TableCell>
              </TableRow>
              {q.entries.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="text-sm tabular-nums">{formatReceiptDate(e.paidAt)}</TableCell>
                  <TableCell className="max-w-48 truncate text-sm" title={e.supplier}>{e.supplier}</TableCell>
                  <TableCell className="max-w-64 truncate text-sm text-muted-foreground" title={e.label}>{e.label}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="font-normal">{categoryLabel(e.category)}</Badge>
                  </TableCell>
                  <TableCell className={`text-sm ${e.paymentMethod ? "" : "text-amber-700 dark:text-amber-400"}`}>
                    {paymentMethodLabel(e.paymentMethod)}
                  </TableCell>
                  <TableCell className="max-w-48 text-sm">
                    {e.documentName ? (
                      <button
                        type="button"
                        title={`Voir ${e.documentName}`}
                        onClick={() => setViewing(e)}
                        className="flex max-w-full items-center gap-1.5 rounded-sm outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      >
                        <Paperclip className="size-3.5 shrink-0" />
                        <span className="truncate">{e.reference ?? e.documentName}</span>
                      </button>
                    ) : (
                      <span className={`block truncate ${e.reference ? "" : "text-amber-700 dark:text-amber-400"}`}>
                        {e.reference ?? "À compléter"}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-sm font-medium tabular-nums">{formatCurrency(e.amount)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      title="Ajouter la même dépense à une autre date"
                      onClick={() => setTarget({ mode: "copy", entry: e })}
                    >
                      <Copy className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      title="Modifier ou supprimer la dépense"
                      onClick={() => setTarget({ mode: "edit", entry: e })}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={COLUMNS - 2} className="text-right text-sm font-medium">
                  Total T{q.quarter}
                </TableCell>
                <TableCell className="text-right text-sm font-semibold tabular-nums">{formatCurrency(q.total)}</TableCell>
                <TableCell />
              </TableRow>
            </TableBody>
          ))}
          {entries.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={COLUMNS - 2} className="text-right font-medium">
                  Total des dépenses {year}
                  {cash !== 0 && <span className="font-normal text-muted-foreground"> (dont {formatCurrency(cash)} en espèces)</span>}
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{formatCurrency(total)}</TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        En micro-entreprise, les dépenses ne réduisent ni le chiffre d'affaires à déclarer, ni les cotisations. Le
        registre des achats est obligatoire pour la vente de marchandises et l'hébergement, et selon service-public.fr
        pour les professions libérales en franchise de TVA. Conservez-le 10 ans avec les justificatifs.
      </p>
    </div>
  )
}
