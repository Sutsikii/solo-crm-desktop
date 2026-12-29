import { useState } from "react"
import Link from "next/link"
import { deleteInvoice } from "@/app/actions/invoices"
import { MarkPaidDialog, type PaymentTarget } from "@/components/mark-paid-dialog"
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
import { FileText, Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { InvoiceSheet } from "@/components/invoice-sheet"
import { PaidAtPicker } from "@/components/paid-at-picker"
import { DuplicateInvoiceButton } from "@/components/duplicate-invoice-dialog"
import { invoiceStatusConfig } from "@/lib/status-config"
import { lineTotal } from "@/lib/quantity"

export type SerializedInvoiceLine = {
  id: string
  label: string
  unitPrice: string
  quantity: number
  productId: string | null
  vatRate?: number | null
}

export type SerializedInvoice = {
  id: string
  number: string
  title: string | null
  vatMention: boolean
  vatTreatment?: string | null
  type: "STANDARD" | "DEPOSIT" | "BALANCE" | "CREDIT_NOTE"
  status: "DRAFT" | "SENT" | "PAID" | "OVERDUE" | "CANCELLED"
  contactId: string
  issuedAt: string
  createdAt: string
  paidAt: string | null
  paymentMethod?: string | null
  dueDate: string | null
  quoteId: string | null
  lines: SerializedInvoiceLine[]
}

export type SerializedInvoiceProduct = {
  id: string
  name: string
  price: string
}


const tabs = [
  { value: "all", label: "Toutes" },
  { value: "DRAFT", label: "Brouillons" },
  { value: "SENT", label: "Envoyées" },
  { value: "PAID", label: "Payées" },
  { value: "OVERDUE", label: "En retard" },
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

function InvoiceTable({
  invoices,
  contactId,
  onEdit,
  onDelete,
}: {
  invoices: SerializedInvoice[]
  contactId: string
  onEdit: (inv: SerializedInvoice) => void
  onDelete: (inv: SerializedInvoice) => void
}) {
  const [paying, setPaying] = useState<PaymentTarget | null>(null)

  if (invoices.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        Aucune facture dans cette catégorie.
      </p>
    )
  }

  return (
    <>
    <MarkPaidDialog target={paying} onOpenChange={(v) => { if (!v) setPaying(null) }} />
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Numéro</TableHead>
          <TableHead>Titre</TableHead>
          <TableHead>Statut</TableHead>
          <TableHead className="text-right">Total HT</TableHead>
          <TableHead>Date</TableHead>
          <TableHead>Paiement</TableHead>
          <TableHead className="w-32" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {invoices.map((invoice) => {
          const { label, variant } = invoiceStatusConfig[invoice.status]
          const total = computeTotal(invoice.lines)
          return (
            <TableRow key={invoice.id}>
              <TableCell className="font-mono text-sm">{invoice.number}</TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {invoice.title ?? <span className="italic">Sans titre</span>}
              </TableCell>
              <TableCell>
                <Badge variant={variant}>{label}</Badge>
              </TableCell>
              <TableCell className="text-right font-medium">
                {formatCurrency(total)}
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {formatDate(invoice.issuedAt)}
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
              <TableCell>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    title="Aperçu PDF"
                    asChild
                  >
                    <Link href={`/dashboard/contacts/${contactId}/invoices/${invoice.id}`}>
                      <FileText className="size-3.5" />
                    </Link>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    title="Modifier"
                    onClick={() => onEdit(invoice)}
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                  <DuplicateInvoiceButton invoice={invoice} contactId={contactId} compact />
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 text-destructive hover:text-destructive"
                    title={invoice.status === "DRAFT" ? "Supprimer" : "Facture émise : annulez-la par un avoir"}
                    disabled={invoice.status !== "DRAFT"}
                    onClick={() => onDelete(invoice)}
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
    </>
  )
}

export function ContactInvoices({
  contactId,
  initialInvoices,
  products,
}: {
  contactId: string
  initialInvoices: SerializedInvoice[]
  products: SerializedInvoiceProduct[]
}) {
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingInvoice, setEditingInvoice] = useState<SerializedInvoice | undefined>(undefined)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [deletingInvoice, setDeletingInvoice] = useState<SerializedInvoice | undefined>(undefined)
  const [deleting, setDeleting] = useState(false)

  function openCreate() {
    setEditingInvoice(undefined)
    setSheetOpen(true)
  }

  function openEdit(invoice: SerializedInvoice) {
    setEditingInvoice(invoice)
    setSheetOpen(true)
  }

  function openDelete(invoice: SerializedInvoice) {
    setDeletingInvoice(invoice)
    setDeleteDialogOpen(true)
  }

  async function handleDelete() {
    if (!deletingInvoice) return
    setDeleting(true)
    try {
      await deleteInvoice(deletingInvoice.id, contactId)
    } finally {
      setDeleting(false)
      setDeleteDialogOpen(false)
    }
  }

  const counts = initialInvoices.reduce(
    (acc, inv) => {
      acc[inv.status] = (acc[inv.status] ?? 0) + 1
      acc.all++
      return acc
    },
    { all: 0, DRAFT: 0, SENT: 0, PAID: 0, OVERDUE: 0, CANCELLED: 0 }
  )

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Factures</CardTitle>
          <Button size="sm" onClick={openCreate}>
            <Plus className="size-4 mr-2" />
            Nouvelle facture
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
                <InvoiceTable
                  invoices={initialInvoices}
                  contactId={contactId}
                  onEdit={openEdit}
                  onDelete={openDelete}
                />
              </TabsContent>
              {(["DRAFT", "SENT", "PAID", "OVERDUE"] as const).map((status) => (
                <TabsContent key={status} value={status}>
                  <InvoiceTable
                    invoices={initialInvoices.filter((inv) => inv.status === status)}
                    contactId={contactId}
                    onEdit={openEdit}
                    onDelete={openDelete}
                  />
                </TabsContent>
              ))}
            </div>
          </Tabs>
        </CardContent>
      </Card>

      <InvoiceSheet
        key={editingInvoice?.id ?? "new"}
        open={sheetOpen}
        onOpenChange={(v) => {
          setSheetOpen(v)
          if (!v) setEditingInvoice(undefined)
        }}
        contactId={contactId}
        products={products}
        invoice={editingInvoice}
      />

      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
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
