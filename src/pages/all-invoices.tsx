// Page /dashboard/administratif/invoices
import { PageLoading } from "@/components/page-loading"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  BreadcrumbLink,
} from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import {
  SidebarInset,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { getAllInvoices } from "@/app/actions/invoices"
import { getAllProducts } from "@/app/actions/products"
import { AllInvoicesTable } from "@/components/all-invoices-table"
import type { AllInvoiceRow } from "@/components/all-invoices-table"
import { usePageData } from "@/lib/data"
import { lineTotal } from "@/lib/quantity"

export default function InvoicesPage() {
  const data = usePageData(() => Promise.all([getAllInvoices(), getAllProducts()]), [])
  if (!data) return <PageLoading />
  const [invoices, rawProducts] = data

  const products = rawProducts.map((p) => ({
    id: p.id,
    name: p.name,
    price: String(p.price),
  }))

  const rows: AllInvoiceRow[] = invoices.map((inv) => {
    const total = inv.lines.reduce(
      (sum, l) => sum + lineTotal(String(l.unitPrice), l.quantity),
      0
    )
    const contact = inv.contact
    const contactName =
      contact.firstName && contact.lastName
        ? `${contact.firstName} ${contact.lastName}`
        : contact.company ?? "—"

    return {
      id: inv.id,
      number: inv.number,
      title: inv.title,
      type: inv.type as AllInvoiceRow["type"],
      status: inv.status as AllInvoiceRow["status"],
      vatMention: inv.vatMention,
      vatTreatment: inv.vatTreatment,
      issuedAt: inv.issuedAt,
      paidAt: inv.paidAt ?? null,
      paymentMethod: inv.paymentMethod ?? null,
      dueDate: inv.dueDate ?? null,
      quoteId: inv.quoteId ?? null,
      total,
      createdAt: inv.createdAt,
      contactId: inv.contactId,
      contactName,
      lines: inv.lines.map((l) => ({
        id: l.id,
        label: l.label,
        unitPrice: String(l.unitPrice),
        quantity: l.quantity,
        productId: l.productId,
        vatRate: l.vatRate ?? null,
      })),
    }
  })

  return (
    <SidebarInset>
      <header className="flex h-16 shrink-0 items-center gap-2 transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
        <div className="flex items-center gap-2 px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator
            orientation="vertical"
            className="mr-2 data-[orientation=vertical]:h-4"
          />
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink href="/dashboard">Tableau de bord</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>Factures</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-4 p-6 pt-4">
        <div>
          <h1 className="text-[28px] font-light tracking-tight">Toutes les factures</h1>
          <p className="text-[15px] text-muted-foreground mt-1">
            {rows.length} facture{rows.length !== 1 ? "s" : ""} au total
          </p>
        </div>
        <AllInvoicesTable invoices={rows} products={products} />
      </div>
    </SidebarInset>
  )
}
