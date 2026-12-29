import { useState } from "react"
import Link from "next/link"
import { deleteInvoice, setInvoiceStatus } from "@/app/actions/invoices"
import { MarkPaidDialog, type PaymentTarget } from "@/components/mark-paid-dialog"
import { paymentMethodLabel } from "@/lib/payment-methods"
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ChevronDown, ChevronLeft, ChevronRight, Download, FileText, Loader2, Pencil, Trash2 } from "lucide-react"
import { InvoiceSheet } from "@/components/invoice-sheet"
import { PaidAtPicker } from "@/components/paid-at-picker"
import { DuplicateInvoiceButton } from "@/components/duplicate-invoice-dialog"
import type { SerializedInvoice, SerializedInvoiceProduct } from "@/components/contact-invoices"
import { downloadCsv, formatDateForCsv } from "@/lib/export-csv"
import { notifyError } from "@/components/error-notice"
import { invoiceStatusConfig, nextInvoiceStatuses, type InvoiceStatus } from "@/lib/status-config"

export type AllInvoiceRow = {
  id: string
  number: string
  title: string | null
  type: "STANDARD" | "DEPOSIT" | "BALANCE" | "CREDIT_NOTE"
  status: "DRAFT" | "SENT" | "PAID" | "OVERDUE" | "CANCELLED"
  vatMention: boolean
  vatTreatment?: string | null
  issuedAt: string
  paidAt: string | null
  paymentMethod?: string | null
  dueDate: string | null
  quoteId: string | null
  total: number
  createdAt: string
  contactId: string
  contactName: string
  lines: { id: string; label: string; unitPrice: string; quantity: number; productId: string | null }[]
}


function formatDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "short" }).format(new Date(iso))
}

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

export function AllInvoicesTable({
  invoices,
  products,
}: {
  invoices: AllInvoiceRow[]
  products: SerializedInvoiceProduct[]
}) {
  const PAGE_SIZE = 25
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const [editingInvoice, setEditingInvoice] = useState<SerializedInvoice | undefined>(undefined)
  const [deletingInvoice, setDeletingInvoice] = useState<AllInvoiceRow | undefined>(undefined)
  const [deleting, setDeleting] = useState(false)
  const [paying, setPaying] = useState<PaymentTarget | null>(null)
  // Payée → autre statut : confirmation, l'encaissement est effacé.
  const [unpaying, setUnpaying] = useState<{ invoice: AllInvoiceRow; status: InvoiceStatus } | null>(null)
  const [statusUpdatingId, setStatusUpdatingId] = useState<string | null>(null)

  async function handleStatusChange(invoice: AllInvoiceRow, status: InvoiceStatus) {
    if (status === invoice.status) return
    // Passage à « Payée » : date et mode de règlement pour le livre des recettes.
    if (status === "PAID" && !invoice.paidAt) {
      setPaying(invoice)
      return
    }
    if (invoice.paidAt && status !== "PAID") {
      setUnpaying({ invoice, status })
      return
    }
    await applyStatus(invoice, status)
  }

  async function applyStatus(invoice: AllInvoiceRow, status: InvoiceStatus) {
    setStatusUpdatingId(invoice.id)
    try {
      await setInvoiceStatus(invoice.id, status)
    } catch (err) {
      notifyError(err instanceof Error ? err.message : String(err))
    } finally {
      setStatusUpdatingId(null)
    }
  }

  async function handleDelete() {
    if (!deletingInvoice) return
    setDeleting(true)
    try {
      await deleteInvoice(deletingInvoice.id, deletingInvoice.contactId)
    } finally {
      setDeleting(false)
      setDeletingInvoice(undefined)
    }
  }

  function handleExportCsv() {
    downloadCsv("factures.csv", [
      ["Numéro", "Contact", "Titre", "Type", "Statut", "Total HT (€)", "Date d'émission", "Date de paiement", "Mode de règlement"],
      ...filtered.map((inv) => [
        inv.number,
        inv.contactName,
        inv.title,
        inv.type,
        invoiceStatusConfig[inv.status].label,
        inv.total.toFixed(2),
        formatDateForCsv(inv.issuedAt),
        formatDateForCsv(inv.paidAt),
        inv.paidAt ? paymentMethodLabel(inv.paymentMethod) : "",
      ]),
    ])
  }

  function handleSearchChange(value: string) {
    setSearch(value)
    setPage(0)
  }

  const filtered = invoices.filter((inv) => {
    const s = search.toLowerCase()
    return (
      inv.number.toLowerCase().includes(s) ||
      inv.contactName.toLowerCase().includes(s) ||
      (inv.title ?? "").toLowerCase().includes(s)
    )
  })

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const paginated = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)

  return (
    <div className="space-y-4">
      <Dialog open={!!deletingInvoice} onOpenChange={(v) => { if (!v) setDeletingInvoice(undefined) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Supprimer la facture</DialogTitle>
            <DialogDescription>
              Êtes-vous sûr de vouloir supprimer la facture{" "}
              <span className="font-medium text-foreground">{deletingInvoice?.number}</span>
              {deletingInvoice?.title ? ` — ${deletingInvoice.title}` : ""} ? Cette action est
              irréversible.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeletingInvoice(undefined)} disabled={deleting}>
              Annuler
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting && <Loader2 className="size-4 mr-2 animate-spin" />}
              {deleting ? "Suppression..." : "Supprimer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!unpaying} onOpenChange={(v) => { if (!v) setUnpaying(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Effacer l&apos;encaissement ?</DialogTitle>
            <DialogDescription>
              La facture <span className="font-medium text-foreground">{unpaying?.invoice.number}</span> est payée. En
              passant à « {unpaying && invoiceStatusConfig[unpaying.status].label} », sa date de paiement et son mode de
              règlement sont effacés, et elle sort du livre des recettes et du suivi fiscal.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUnpaying(null)}>
              Annuler
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (unpaying) void applyStatus(unpaying.invoice, unpaying.status)
                setUnpaying(null)
              }}
            >
              Effacer l&apos;encaissement
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <MarkPaidDialog target={paying} onOpenChange={(v) => { if (!v) setPaying(null) }} />

      {editingInvoice && (
        <InvoiceSheet
          key={editingInvoice.id}
          open={!!editingInvoice}
          onOpenChange={(v) => { if (!v) setEditingInvoice(undefined) }}
          contactId={editingInvoice.contactId}
          products={products}
          invoice={editingInvoice}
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
              <TableHead>Paiement</TableHead>
              <TableHead className="text-right">Total HT</TableHead>
              <TableHead>Date</TableHead>
              <TableHead className="w-28" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginated.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="py-10 text-center text-sm text-muted-foreground">
                  Aucune facture trouvée.
                </TableCell>
              </TableRow>
            )}
            {paginated.map((invoice) => {
              const { label, variant } = invoiceStatusConfig[invoice.status]
              return (
                <TableRow key={invoice.id}>
                  <TableCell className="font-mono text-sm">{invoice.number}</TableCell>
                  <TableCell>
                    <Link
                      href={`/dashboard/contacts/${invoice.contactId}`}
                      className="text-sm hover:underline"
                    >
                      {invoice.contactName}
                    </Link>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {invoice.title ?? <span className="italic">Sans titre</span>}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild disabled={statusUpdatingId === invoice.id}>
                        <button
                          type="button"
                          className="group rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          title="Changer le statut"
                        >
                          <Badge variant={variant} className="cursor-pointer gap-1 transition-opacity group-hover:opacity-80">
                            {statusUpdatingId === invoice.id && <Loader2 className="size-3 animate-spin" />}
                            {label}
                            <ChevronDown className="size-3 opacity-60" />
                          </Badge>
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start">
                        <DropdownMenuRadioGroup
                          value={invoice.status}
                          onValueChange={(v) => handleStatusChange(invoice, v as InvoiceStatus)}
                        >
                          {nextInvoiceStatuses(invoice.status).map((s) => (
                            <DropdownMenuRadioItem key={s} value={s}>
                              <Badge variant={invoiceStatusConfig[s].variant}>
                                {invoiceStatusConfig[s].label}
                              </Badge>
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                  <TableCell>
                    {invoice.paidAt ? (
                      <PaidAtPicker invoice={{ ...invoice, paidAt: invoice.paidAt }} />
                    ) : invoice.status === "CANCELLED" ? (
                  <span className="text-sm text-muted-foreground">—</span>
                ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs text-green-600 dark:text-green-400 border-green-300 dark:border-green-500/40 hover:bg-green-50 dark:hover:bg-green-500/10 hover:text-green-700 dark:hover:text-green-300"
                        onClick={() => setPaying(invoice)}
                      >
                        {invoice.type === "CREDIT_NOTE" ? "Marquer remboursé" : "Marquer payée"}
                      </Button>
                    )}
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    {formatCurrency(invoice.total)}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {formatDate(invoice.issuedAt)}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        title="Modifier"
                        onClick={() => setEditingInvoice(invoice)}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" className="size-8" title="Aperçu PDF" asChild>
                        <Link href={`/dashboard/contacts/${invoice.contactId}/invoices/${invoice.id}`}>
                          <FileText className="size-3.5" />
                        </Link>
                      </Button>
                      <DuplicateInvoiceButton invoice={invoice} contactId={invoice.contactId} compact />
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8 text-destructive hover:text-destructive"
                        title={invoice.status === "DRAFT" ? "Supprimer" : "Facture émise : annulez-la par un avoir"}
                        disabled={invoice.status !== "DRAFT"}
                        onClick={() => setDeletingInvoice(invoice)}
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
          {filtered.length} facture{filtered.length !== 1 ? "s" : ""}
          {filtered.length > PAGE_SIZE ? ` · Page ${page + 1} sur ${pageCount}` : ""}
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
