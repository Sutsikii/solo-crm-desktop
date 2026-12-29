// Page /dashboard/administratif/recurrentes : factures préparées à chaque échéance.
import { useState } from "react"
import { useSearchParams } from "react-router"
import Link from "next/link"
import { Loader2, Pause, Pencil, Play, Plus, Repeat, Trash2 } from "lucide-react"
import { getAllContacts } from "@/app/actions/contacts"
import { getInvoiceWithLines } from "@/app/actions/invoices"
import { getAllProducts } from "@/app/actions/products"
import {
  deleteRecurringInvoice,
  getRecurringInvoices,
  setRecurringInvoicePaused,
  type RecurringInvoice,
} from "@/app/actions/recurring"
import { notifyError } from "@/components/error-notice"
import { formatCurrency } from "@/components/line-items"
import { PageLoading } from "@/components/page-loading"
import { RecurringInvoiceSheet, type RecurringSource } from "@/components/recurring-invoice-sheet"
import { Badge } from "@/components/ui/badge"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Separator } from "@/components/ui/separator"
import { SidebarInset, SidebarTrigger } from "@/components/ui/sidebar"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { contactLabel } from "@/lib/contact-label"
import { usePageData } from "@/lib/data"
import { intervalLabel, textFor } from "@/lib/recurring"
import { invoiceStatusConfig } from "@/lib/status-config"

const stateBadge = {
  ACTIVE: { label: "Active", variant: "success" },
  PAUSED: { label: "En pause", variant: "warning" },
  ENDED: { label: "Terminée", variant: "neutral" },
} as const

const formatDay = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium" }).format(new Date(`${iso.slice(0, 10)}T12:00:00`))

export default function RecurringInvoicesPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  // Arrivée depuis une facture (« Répéter ») : formulaire prérempli.
  const invoiceId = searchParams.get("facture")
  const data = usePageData(
    () =>
      Promise.all([
        getRecurringInvoices(),
        getAllContacts(),
        getAllProducts(),
        invoiceId ? getInvoiceWithLines(invoiceId) : null,
      ]),
    [invoiceId]
  )
  const [editing, setEditing] = useState<RecurringSource | null>(null)
  const [deleting, setDeleting] = useState<RecurringInvoice | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  if (!data) return <PageLoading />
  const [items, rawContacts, products, invoice] = data
  const contacts = rawContacts
    .map((c) => ({ id: c.id, name: contactLabel(c) }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"))
  const source: RecurringSource | null = editing ?? (invoice ? { kind: "invoice", invoice } : null)

  function closeSheet() {
    setEditing(null)
    if (invoiceId) setSearchParams({}, { replace: true })
  }

  async function run(id: string, action: () => Promise<void>) {
    setBusyId(id)
    try {
      await action()
    } catch (err) {
      notifyError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
      setDeleting(null)
    }
  }

  return (
    <SidebarInset>
      <header className="flex h-16 shrink-0 items-center gap-2 transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
        <div className="flex items-center gap-2 px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink href="/dashboard">Tableau de bord</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>Factures récurrentes</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-4 p-6 pt-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[28px] font-light tracking-tight">Factures récurrentes</h1>
            <p className="mt-1 text-[15px] text-muted-foreground">
              Un brouillon est préparé à chaque échéance, à relire et envoyer vous-même.
            </p>
          </div>
          <Button size="sm" onClick={() => setEditing({ kind: "new" })}>
            <Plus className="mr-1.5 size-4" />
            Nouvelle récurrence
          </Button>
        </div>

        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border bg-card px-6 py-14 text-center">
            <Repeat className="size-6 text-muted-foreground" strokeWidth={1.5} aria-hidden />
            <p className="text-[15px]">Aucune facture récurrente</p>
            <p className="max-w-md text-sm text-muted-foreground">
              Créez-en une ici, ou ouvrez une facture existante et choisissez « Répéter ».
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Client</TableHead>
                  <TableHead>Objet</TableHead>
                  <TableHead>Fréquence</TableHead>
                  <TableHead>Prochaine</TableHead>
                  <TableHead className="text-right">Total HT</TableHead>
                  <TableHead>Dernière facture</TableHead>
                  <TableHead>État</TableHead>
                  <TableHead className="w-28" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((r) => {
                  const badge = stateBadge[r.state]
                  const busy = busyId === r.id
                  return (
                    <TableRow key={r.id}>
                      <TableCell>
                        <Link href={`/dashboard/contacts/${r.contactId}`} className="text-sm hover:underline">
                          {r.contactName}
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-64 truncate text-sm text-muted-foreground">
                        {textFor(r.title, r.textDate, r.nextDate)}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{intervalLabel(r.interval)}</TableCell>
                      <TableCell className="text-sm">
                        {r.state === "ACTIVE" ? formatDay(r.nextDate) : "—"}
                        {r.state === "ACTIVE" && r.endDate && (
                          <span className="block text-xs text-muted-foreground">jusqu&apos;au {formatDay(r.endDate)}</span>
                        )}
                      </TableCell>
                      <TableCell className="num text-right">{formatCurrency(r.total)}</TableCell>
                      <TableCell className="text-sm">
                        {r.lastInvoice ? (
                          <Link
                            href={`/dashboard/contacts/${r.contactId}/invoices/${r.lastInvoice.id}`}
                            className="hover:underline"
                          >
                            {r.lastInvoice.status === "DRAFT"
                              ? "Brouillon à envoyer"
                              : `${r.lastInvoice.number} · ${invoiceStatusConfig[r.lastInvoice.status].label}`}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          {r.state !== "ENDED" && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8"
                              title={r.paused ? "Reprendre à la prochaine échéance" : "Mettre en pause"}
                              aria-label={r.paused ? "Reprendre" : "Mettre en pause"}
                              disabled={busy}
                              onClick={() => run(r.id, () => setRecurringInvoicePaused(r.id, !r.paused))}
                            >
                              {busy ? (
                                <Loader2 className="size-3.5 animate-spin" />
                              ) : r.paused ? (
                                <Play className="size-3.5" />
                              ) : (
                                <Pause className="size-3.5" />
                              )}
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8"
                            title="Modifier"
                            aria-label="Modifier"
                            onClick={() => setEditing({ kind: "template", template: r })}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8 text-destructive hover:text-destructive"
                            title="Supprimer"
                            aria-label="Supprimer"
                            onClick={() => setDeleting(r)}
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
        )}
      </div>

      {source && (
        <RecurringInvoiceSheet
          source={source}
          contacts={contacts}
          products={products}
          onClose={closeSheet}
        />
      )}

      <Dialog open={!!deleting} onOpenChange={(v) => { if (!v) setDeleting(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Supprimer cette facture récurrente ?</DialogTitle>
            <DialogDescription>
              Plus aucun brouillon ne sera préparé pour{" "}
              <span className="font-medium text-foreground">{deleting?.contactName}</span>. Les factures déjà
              préparées ou envoyées sont conservées.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)} disabled={busyId !== null}>
              Annuler
            </Button>
            <Button
              variant="destructive"
              disabled={busyId !== null}
              onClick={() => deleting && void run(deleting.id, () => deleteRecurringInvoice(deleting.id))}
            >
              Supprimer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SidebarInset>
  )
}
