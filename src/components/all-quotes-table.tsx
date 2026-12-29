import { useState } from "react"
import Link from "next/link"
import { deleteQuote } from "@/app/actions/quotes"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ChevronLeft, ChevronRight, Download, FileText, FilePlus, Loader2, Pencil, Trash2 } from "lucide-react"
import { QuoteSheet } from "@/components/quote-sheet"
import { toLineStates } from "@/components/line-items"
import { InvoiceSheet } from "@/components/invoice-sheet"
import type { SerializedQuote, SerializedProduct } from "@/components/contact-quotes"
import type { SerializedInvoiceProduct } from "@/components/contact-invoices"
import { downloadCsv, formatDateForCsv } from "@/lib/export-csv"
import { quoteStatusConfig, type QuoteStatus } from "@/lib/status-config"
import { validityLabel } from "@/lib/quote-terms"

export type AllQuoteRow = {
  id: string
  number: string
  title: string | null
  status: QuoteStatus
  issuedAt: string
  validUntil?: string | null
  total: number
  createdAt: string
  contactId: string
  contactName: string
  dailyRate: string | null
  lines: { id: string; label: string; unitPrice: string; quantity: number; productId: string | null }[]
}


function formatDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "short" }).format(new Date(iso))
}

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

export function AllQuotesTable({
  quotes,
  products,
  invoiceProducts,
}: {
  quotes: AllQuoteRow[]
  products: SerializedProduct[]
  invoiceProducts: SerializedInvoiceProduct[]
}) {
  const PAGE_SIZE = 25
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const [editingQuote, setEditingQuote] = useState<SerializedQuote | undefined>(undefined)
  const [deletingQuote, setDeletingQuote] = useState<AllQuoteRow | undefined>(undefined)
  const [deleting, setDeleting] = useState(false)
  const [invoiceSheetOpen, setInvoiceSheetOpen] = useState(false)
  const [invoiceSourceQuote, setInvoiceSourceQuote] = useState<AllQuoteRow | undefined>(undefined)

  async function handleDelete() {
    if (!deletingQuote) return
    setDeleting(true)
    await deleteQuote(deletingQuote.id, deletingQuote.contactId)
    setDeleting(false)
    setDeletingQuote(undefined)
  }

  function handleExportCsv() {
    downloadCsv("devis.csv", [
      ["Numéro", "Contact", "Titre", "Statut", "Total HT (€)", "Date"],
      ...filtered.map((q) => [
        q.number,
        q.contactName,
        q.title,
        quoteStatusConfig[q.status].label,
        q.total.toFixed(2),
        formatDateForCsv(q.issuedAt),
      ]),
    ])
  }

  function handleSearchChange(value: string) {
    setSearch(value)
    setPage(0)
  }

  const filtered = quotes.filter((q) => {
    const s = search.toLowerCase()
    return (
      q.number.toLowerCase().includes(s) ||
      q.contactName.toLowerCase().includes(s) ||
      (q.title ?? "").toLowerCase().includes(s)
    )
  })

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const paginated = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)

  return (
    <div className="space-y-4">
      <Dialog open={!!deletingQuote} onOpenChange={(v) => { if (!v) setDeletingQuote(undefined) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Supprimer le devis</DialogTitle>
            <DialogDescription>
              Êtes-vous sûr de vouloir supprimer le devis{" "}
              <span className="font-medium text-foreground">{deletingQuote?.number}</span>
              {deletingQuote?.title ? ` — ${deletingQuote.title}` : ""} ? Cette action est
              irréversible.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeletingQuote(undefined)} disabled={deleting}>
              Annuler
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting && <Loader2 className="size-4 mr-2 animate-spin" />}
              {deleting ? "Suppression..." : "Supprimer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {editingQuote && (
        <QuoteSheet
          key={editingQuote.id}
          open={!!editingQuote}
          onOpenChange={(v) => { if (!v) setEditingQuote(undefined) }}
          contactId={editingQuote.contactId}
          products={products}
          quote={editingQuote}
        />
      )}

      {invoiceSourceQuote && (
        <InvoiceSheet
          key={`invoice-from-${invoiceSourceQuote.id}`}
          open={invoiceSheetOpen}
          onOpenChange={(v) => {
            setInvoiceSheetOpen(v)
            if (!v) setInvoiceSourceQuote(undefined)
          }}
          contactId={invoiceSourceQuote.contactId}
          products={invoiceProducts}
          quoteId={invoiceSourceQuote.id}
          initialTitle={invoiceSourceQuote.title ?? undefined}
          initialLines={toLineStates(invoiceSourceQuote.lines)}
        />
      )}

      <div className="flex items-center gap-3">
        <Input
          placeholder="Rechercher par numéro, contact ou titre…"
          value={search}
          onChange={(e) => handleSearchChange(e.target.value)}
          className="max-w-sm"
        />
        <Button variant="outline" size="sm" onClick={handleExportCsv} className="ml-auto shrink-0">
          <Download className="size-4 mr-2" />
          Exporter CSV
        </Button>
      </div>

      <div className="bg-card overflow-hidden rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Numéro</TableHead>
              <TableHead>Contact</TableHead>
              <TableHead>Titre</TableHead>
              <TableHead>Statut</TableHead>
              <TableHead className="text-right">Total HT</TableHead>
              <TableHead>Date</TableHead>
              <TableHead className="w-28" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginated.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-sm text-muted-foreground">
                  Aucun devis trouvé.
                </TableCell>
              </TableRow>
            )}
            {paginated.map((quote) => {
              const { label, variant } = quoteStatusConfig[quote.status]
              return (
                <TableRow key={quote.id}>
                  <TableCell className="font-mono text-sm">{quote.number}</TableCell>
                  <TableCell>
                    <Link
                      href={`/dashboard/contacts/${quote.contactId}`}
                      className="text-sm hover:underline"
                    >
                      {quote.contactName}
                    </Link>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {quote.title ?? <span className="italic">Sans titre</span>}
                  </TableCell>
                  <TableCell>
                    <Badge variant={variant}>{label}</Badge>
                    {quote.status === "SENT" && quote.validUntil && (
                      <span className="ml-2 text-xs text-muted-foreground">{validityLabel(quote.validUntil)}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    {formatCurrency(quote.total)}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {formatDate(quote.issuedAt)}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        title="Modifier"
                        onClick={() => setEditingQuote(quote)}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" className="size-8" title="Aperçu PDF" asChild>
                        <Link href={`/dashboard/contacts/${quote.contactId}/quotes/${quote.id}`}>
                          <FileText className="size-3.5" />
                        </Link>
                      </Button>
                      {quote.status === "ACCEPTED" && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                          title="Créer une facture"
                          onClick={() => {
                            setInvoiceSourceQuote(quote)
                            setInvoiceSheetOpen(true)
                          }}
                        >
                          <FilePlus className="size-3.5" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8 text-destructive hover:text-destructive"
                        title="Supprimer"
                        onClick={() => setDeletingQuote(quote)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {filtered.length} devis{filtered.length > PAGE_SIZE ? ` · Page ${page + 1} sur ${pageCount}` : ""}
        </p>
        {pageCount > 1 && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setPage((p) => p - 1)} disabled={page === 0}>
              <ChevronLeft className="size-4" />
              Précédent
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPage((p) => p + 1)} disabled={page >= pageCount - 1}>
              Suivant
              <ChevronRight className="size-4" />
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
