import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AlertTriangle, ChevronLeft, ChevronRight, Download, FileDown, FileUp, Loader2, Pencil, Plus } from "lucide-react"
import { updateInvoicePayment } from "@/app/actions/invoices"
import { updateExternalReceipt, type ReceiptsBook as ReceiptsBookData } from "@/app/actions/receipts"
import {
  ExternalReceiptDialog,
  ImportExternalReceiptsDialog,
  type ExternalReceiptTarget,
} from "@/components/external-receipt-dialogs"
import { MarkPaidDialog, type PaymentTarget } from "@/components/mark-paid-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { PaymentMethod } from "@/lib/enums"
import { downloadCsv } from "@/lib/export-csv"
import { PAYMENT_METHODS, UNKNOWN_PAYMENT_METHOD_LABEL } from "@/lib/payment-methods"
import {
  formatReceiptDate,
  groupByQuarter,
  receiptNature,
  receiptsBookCsvRows,
  unknownMethodCount,
  hasVat,
  yearTotal,
  yearVat,
  type ReceiptEntry,
} from "@/lib/receipts-book"

const UNKNOWN = "UNKNOWN"

/** TVA et TTC d'une ligne du livre. */
function VatCells({ ht, vat }: { ht: number; vat: number }) {
  return (
    <>
      <TableCell className="text-right text-sm tabular-nums">{formatCurrency(vat)}</TableCell>
      <TableCell className="text-right text-sm tabular-nums">{formatCurrency(ht + vat)}</TableCell>
    </>
  )
}

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

function MethodSelect({ entry }: { entry: ReceiptEntry }) {
  const [saving, setSaving] = useState(false)
  async function change(v: string) {
    setSaving(true)
    try {
      const paymentMethod = v === UNKNOWN ? "" : (v as PaymentMethod)
      if (entry.external) {
        await updateExternalReceipt(entry.id, {
          paidAt: entry.paidAt.slice(0, 10),
          client: entry.client,
          label: entry.title ?? "",
          amount: entry.amount,
          paymentMethod,
          reference: entry.number,
        })
      } else {
        await updateInvoicePayment(entry.id, { paymentMethod })
      }
    } finally {
      setSaving(false)
    }
  }
  return (
    <Select value={entry.paymentMethod ?? UNKNOWN} onValueChange={change} disabled={saving}>
      <SelectTrigger
        size="sm"
        aria-label={`Mode de règlement de ${entry.number ?? entry.title ?? "la recette"}`}
        className={`h-7 w-40 text-xs ${entry.paymentMethod ? "" : "border-amber-300 text-amber-700 dark:border-amber-500/40 dark:text-amber-400"}`}
      >
        {saving && <Loader2 className="size-3 animate-spin" />}
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PAYMENT_METHODS.map((m) => (
          <SelectItem key={m.value} value={m.value}>
            {m.label}
          </SelectItem>
        ))}
        <SelectItem value={UNKNOWN}>{UNKNOWN_PAYMENT_METHOD_LABEL}</SelectItem>
      </SelectContent>
    </Select>
  )
}

export function ReceiptsBook({ book, years }: { book: ReceiptsBookData; years: number[] }) {
  const { year, entries, issuer } = book
  const router = useRouter()
  const [, startTransition] = useTransition()
  const [editing, setEditing] = useState<PaymentTarget | null>(null)
  const [editingExternal, setEditingExternal] = useState<ExternalReceiptTarget | null>(null)
  const [importing, setImporting] = useState(false)
  const [exportingPdf, setExportingPdf] = useState(false)
  const quarters = groupByQuarter(entries)
  const total = yearTotal(entries)
  const withVat = hasVat(entries)
  const unknown = unknownMethodCount(entries)
  const allYears = Array.from(new Set([...years, year])).sort((a, b) => b - a)
  const idx = allYears.indexOf(year)
  const older = allYears[idx + 1] as number | undefined
  const newer = idx > 0 ? allYears[idx - 1] : undefined
  const goToYear = (y: number) =>
    startTransition(() => router.push(`/dashboard/administratif/recettes?year=${y}`))

  function handleCsv() {
    downloadCsv(`livre-des-recettes-${year}.csv`, receiptsBookCsvRows(entries, year), ";")
  }

  async function handlePdf() {
    setExportingPdf(true)
    try {
      const { renderReceiptsBookPdf } = await import("@/lib/receipts-book-pdf")
      const bytes = await renderReceiptsBookPdf({ year, entries, issuer })
      const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }))
      const a = document.createElement("a")
      a.href = url
      a.download = `livre-des-recettes-${year}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } finally {
      setExportingPdf(false)
    }
  }

  return (
    <div className="space-y-6">
      <MarkPaidDialog target={editing} onOpenChange={(v) => { if (!v) setEditing(null) }} />
      <ExternalReceiptDialog
        target={editingExternal}
        defaultYear={year}
        onOpenChange={(v) => { if (!v) setEditingExternal(null) }}
      />
      <ImportExternalReceiptsDialog
        open={importing}
        onOpenChange={setImporting}
        onImported={(ys) => { if (ys.length && !ys.includes(year)) goToYear(Math.max(...ys)) }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-light tracking-tight">Livre des recettes</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Encaissements de {year}, dans l'ordre chronologique. Registre obligatoire en micro-entreprise.
          </p>
        </div>
        <div className="flex items-center gap-1">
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
              {allYears.map((y) => (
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
          <Button variant="outline" size="sm" className="ml-2" onClick={() => setEditingExternal("new")} title="Encaissement dont la facture a été faite hors du CRM">
            <Plus className="size-4" />
            Recette hors CRM
          </Button>
          <Button variant="outline" size="sm" onClick={() => setImporting(true)} title="Importer des recettes hors CRM depuis un CSV">
            <FileUp className="size-4" />
            Importer
          </Button>
          <Button variant="outline" size="sm" onClick={handleCsv}>
            <Download className="size-4" />
            CSV
          </Button>
          <Button variant="outline" size="sm" onClick={handlePdf} disabled={exportingPdf}>
            {exportingPdf ? <Loader2 className="size-4 animate-spin" /> : <FileDown className="size-4" />}
            PDF
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {quarters.map((q) => (
          <Card key={q.quarter} className="gap-1 py-4">
            <CardHeader className="px-4">
              <CardTitle className="text-xs font-normal text-muted-foreground">T{q.quarter} {year}</CardTitle>
            </CardHeader>
            <CardContent className="px-4 text-lg font-medium tabular-nums">{formatCurrency(q.total)}</CardContent>
          </Card>
        ))}
        <Card className="gap-1 py-4 bg-foreground text-background dark:bg-secondary dark:text-foreground">
          <CardHeader className="px-4">
            <CardTitle className="text-xs font-normal opacity-70">Total {year}</CardTitle>
          </CardHeader>
          <CardContent className="px-4 text-lg font-medium tabular-nums">{formatCurrency(total)}</CardContent>
        </Card>
      </div>

      {unknown > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            {unknown} encaissement{unknown > 1 ? "s n'ont" : " n'a"} pas de mode de règlement. Choisissez-le dans la colonne « Règlement ».
          </span>
        </div>
      )}

      <div className="bg-card overflow-hidden rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date d'encaissement</TableHead>
              <TableHead>N° de pièce</TableHead>
              <TableHead>Client</TableHead>
              <TableHead>Nature</TableHead>
              <TableHead>Règlement</TableHead>
              <TableHead className="text-right">{withVat ? "Montant HT" : "Montant"}</TableHead>
              {withVat && <TableHead className="text-right">TVA</TableHead>}
              {withVat && <TableHead className="text-right">TTC</TableHead>}
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          {quarters.map((q) => (
            <TableBody key={q.quarter}>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableCell colSpan={withVat ? 9 : 7} className="py-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {q.label}
                </TableCell>
              </TableRow>
              {q.entries.length === 0 && (
                <TableRow>
                  <TableCell colSpan={withVat ? 9 : 7} className="py-3 text-center text-sm text-muted-foreground">
                    Aucun encaissement.
                  </TableCell>
                </TableRow>
              )}
              {q.entries.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="text-sm tabular-nums">{formatReceiptDate(e.paidAt)}</TableCell>
                  <TableCell className="font-mono text-sm">
                    {e.external ? (
                      e.number ?? <span className="text-muted-foreground">—</span>
                    ) : (
                      <Link href={`/dashboard/contacts/${e.contactId}/invoices/${e.id}`} className="hover:underline">
                        {e.number}
                      </Link>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">{e.client ?? "—"}</TableCell>
                  <TableCell className="max-w-72 truncate text-sm text-muted-foreground" title={receiptNature(e)}>
                    {e.external && <Badge variant="outline" className="mr-1.5">Hors CRM</Badge>}
                    {e.type === "CREDIT_NOTE" && <Badge variant="outline" className="mr-1.5 text-red-600 dark:text-red-400">Avoir</Badge>}
                    {receiptNature(e)}
                  </TableCell>
                  <TableCell>
                    <MethodSelect entry={e} />
                  </TableCell>
                  <TableCell className={`text-right text-sm font-medium tabular-nums ${e.amount < 0 ? "text-red-600 dark:text-red-400" : ""}`}>
                    {formatCurrency(e.amount)}
                  </TableCell>
                  {withVat && <VatCells ht={e.amount} vat={e.vat ?? 0} />}
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      title={e.external ? "Modifier ou supprimer la recette" : "Modifier la date ou le mode de règlement"}
                      onClick={() => (e.external ? setEditingExternal(e) : setEditing({ ...e, number: e.number ?? "" }))}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={5} className="text-right text-sm font-medium">
                  Total T{q.quarter}
                </TableCell>
                <TableCell className="text-right text-sm font-semibold tabular-nums">{formatCurrency(q.total)}</TableCell>
                {withVat && <VatCells ht={q.total} vat={q.vat} />}
                <TableCell />
              </TableRow>
            </TableBody>
          ))}
          <TableFooter>
            <TableRow>
              <TableCell colSpan={5} className="text-right font-medium">
                Total des recettes {year}
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{formatCurrency(total)}</TableCell>
              {withVat && <VatCells ht={total} vat={yearVat(entries)} />}
              <TableCell />
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        Mêmes encaissements que le suivi fiscal : une facture compte à sa date de paiement, un avoir remboursé en
        négatif à sa date de remboursement. Les recettes « Hors CRM » (factures faites ailleurs, par exemple avant
        Solo CRM) se saisissent ou s'importent ici et comptent aussi dans le suivi fiscal. Conservez ce registre (export PDF ou CSV) avec vos justificatifs.
      </p>
    </div>
  )
}
