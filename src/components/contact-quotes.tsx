import { useState } from "react"
import Link from "next/link"
import { deleteQuote } from "@/app/actions/quotes"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { FileText, FilePlus, Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { QuoteSheet } from "@/components/quote-sheet"
import { toLineStates } from "@/components/line-items"
import { InvoiceSheet } from "@/components/invoice-sheet"
import type { SerializedInvoiceProduct } from "@/components/contact-invoices"
import { quoteStatusConfig, type QuoteStatus } from "@/lib/status-config"
import { validityLabel } from "@/lib/quote-terms"
import { lineTotal } from "@/lib/quantity"

export type SerializedQuoteLine = {
  id: string
  label: string
  unitPrice: string
  quantity: number
  productId: string | null
  vatRate?: number | null
}

export type SerializedQuote = {
  id: string
  number: string
  title: string | null
  status: QuoteStatus
  contactId: string
  issuedAt: string
  /** Date limite de l'offre (null : devis antérieur sans validité). */
  validUntil?: string | null
  createdAt: string
  /** TJM HT, null = devis au forfait */
  dailyRate: string | null
  vatMention?: boolean
  vatTreatment?: string | null
  lines: SerializedQuoteLine[]
}

export type SerializedProduct = {
  id: string
  name: string
  price: string
  depositEnabled: boolean
  depositType: "FIXED" | "PERCENTAGE" | null
  depositValue: string | null
}


const tabs = [
  { value: "all", label: "Tous" },
  { value: "DRAFT", label: "Brouillons" },
  { value: "SENT", label: "Envoyés" },
  { value: "ACCEPTED", label: "Acceptés" },
  { value: "REJECTED", label: "Refusés" },
  { value: "EXPIRED", label: "Expirés" },
] as const

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "short" }).format(new Date(iso))
}

function computeTotal(lines: { unitPrice: string; quantity: number }[]) {
  return lines.reduce((sum, l) => sum + lineTotal(l.unitPrice, l.quantity), 0)
}

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

function QuoteTable({
  quotes,
  contactId,
  onEdit,
  onDelete,
  onCreateInvoice,
}: {
  quotes: SerializedQuote[]
  contactId: string
  invoiceProducts: SerializedInvoiceProduct[]
  onEdit: (q: SerializedQuote) => void
  onDelete: (q: SerializedQuote) => void
  onCreateInvoice: (q: SerializedQuote) => void
}) {
  if (quotes.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        Aucun devis dans cette catégorie.
      </p>
    )
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Numéro</TableHead>
          <TableHead>Titre</TableHead>
          <TableHead>Statut</TableHead>
          <TableHead className="text-right">Total HT</TableHead>
          <TableHead>Date</TableHead>
          <TableHead className="w-32" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {quotes.map((quote) => {
          const { label, variant } = quoteStatusConfig[quote.status]
          const total = computeTotal(quote.lines)
          return (
            <TableRow key={quote.id}>
              <TableCell className="font-mono text-sm">{quote.number}</TableCell>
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
                {formatCurrency(total)}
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
                    title="Aperçu PDF"
                    asChild
                  >
                    <Link href={`/dashboard/contacts/${contactId}/quotes/${quote.id}`}>
                      <FileText className="size-3.5" />
                    </Link>
                  </Button>
                  {quote.status === "ACCEPTED" && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                      title="Créer une facture"
                      onClick={() => onCreateInvoice(quote)}
                    >
                      <FilePlus className="size-3.5" />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    title="Modifier"
                    onClick={() => onEdit(quote)}
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 text-destructive hover:text-destructive"
                    title="Supprimer"
                    onClick={() => onDelete(quote)}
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
  )
}

export function ContactQuotes({
  contactId,
  initialQuotes,
  products,
  invoiceProducts,
}: {
  contactId: string
  initialQuotes: SerializedQuote[]
  products: SerializedProduct[]
  invoiceProducts: SerializedInvoiceProduct[]
}) {
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingQuote, setEditingQuote] = useState<SerializedQuote | undefined>(undefined)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [deletingQuote, setDeletingQuote] = useState<SerializedQuote | undefined>(undefined)
  const [deleting, setDeleting] = useState(false)
  const [invoiceSheetOpen, setInvoiceSheetOpen] = useState(false)
  const [invoiceSourceQuote, setInvoiceSourceQuote] = useState<SerializedQuote | undefined>(undefined)

  function openCreate() {
    setEditingQuote(undefined)
    setSheetOpen(true)
  }

  function openEdit(quote: SerializedQuote) {
    setEditingQuote(quote)
    setSheetOpen(true)
  }

  function openDelete(quote: SerializedQuote) {
    setDeletingQuote(quote)
    setDeleteDialogOpen(true)
  }

  function openCreateInvoice(quote: SerializedQuote) {
    setInvoiceSourceQuote(quote)
    setInvoiceSheetOpen(true)
  }

  async function handleDelete() {
    if (!deletingQuote) return
    setDeleting(true)
    await deleteQuote(deletingQuote.id, contactId)
    setDeleting(false)
    setDeleteDialogOpen(false)
  }

  const counts = initialQuotes.reduce(
    (acc, q) => {
      acc[q.status]++
      acc.all++
      return acc
    },
    { all: 0, DRAFT: 0, SENT: 0, ACCEPTED: 0, REJECTED: 0, EXPIRED: 0 }
  )

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Devis</CardTitle>
          <Button size="sm" onClick={openCreate}>
            <Plus className="size-4 mr-2" />
            Nouveau devis
          </Button>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <Tabs defaultValue="all">
            <div className="px-6">
              <TabsList>
                {tabs.map((tab) => (
                  <TabsTrigger key={tab.value} value={tab.value}>
                    {tab.label}
                    {counts[tab.value] > 0 && (
                      <span className="ml-1.5 rounded-full bg-muted-foreground/10 px-1.5 py-0.5 text-xs font-medium tabular-nums leading-none">
                        {counts[tab.value]}
                      </span>
                    )}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>

            <div className="mt-3">
              <TabsContent value="all">
                <QuoteTable
                  quotes={initialQuotes}
                  contactId={contactId}
                  invoiceProducts={invoiceProducts}
                  onEdit={openEdit}
                  onDelete={openDelete}
                  onCreateInvoice={openCreateInvoice}
                />
              </TabsContent>
              {(["DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED"] as const).map((status) => (
                <TabsContent key={status} value={status}>
                  <QuoteTable
                    quotes={initialQuotes.filter((q) => q.status === status)}
                    contactId={contactId}
                    invoiceProducts={invoiceProducts}
                    onEdit={openEdit}
                    onDelete={openDelete}
                    onCreateInvoice={openCreateInvoice}
                  />
                </TabsContent>
              ))}
            </div>
          </Tabs>
        </CardContent>
      </Card>

      <QuoteSheet
        key={editingQuote?.id ?? "new"}
        open={sheetOpen}
        onOpenChange={(v) => {
          setSheetOpen(v)
          if (!v) setEditingQuote(undefined)
        }}
        contactId={contactId}
        products={products}
        quote={editingQuote}
      />

      {invoiceSourceQuote && (
        <InvoiceSheet
          key={`invoice-from-${invoiceSourceQuote.id}`}
          open={invoiceSheetOpen}
          onOpenChange={(v) => {
            setInvoiceSheetOpen(v)
            if (!v) setInvoiceSourceQuote(undefined)
          }}
          contactId={contactId}
          products={invoiceProducts}
          quoteId={invoiceSourceQuote.id}
          initialTitle={invoiceSourceQuote.title ?? undefined}
          initialLines={toLineStates(invoiceSourceQuote.lines)}
        />
      )}

      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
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
            <Button
              variant="outline"
              onClick={() => setDeleteDialogOpen(false)}
              disabled={deleting}
            >
              Annuler
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting && <Loader2 className="size-4 mr-2 animate-spin" />}
              {deleting ? "Suppression..." : "Supprimer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
