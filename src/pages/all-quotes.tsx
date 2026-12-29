// Page /dashboard/administratif/devis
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
import { getAllQuotes } from "@/app/actions/quotes"
import { getAllProducts } from "@/app/actions/products"
import { AllQuotesTable } from "@/components/all-quotes-table"
import type { AllQuoteRow } from "@/components/all-quotes-table"
import { usePageData } from "@/lib/data"
import { lineTotal } from "@/lib/quantity"

export default function DevisPage() {
  const data = usePageData(() => Promise.all([getAllQuotes(), getAllProducts()]), [])
  if (!data) return <PageLoading />
  const [quotes, rawProducts] = data

  const products = rawProducts.map((p) => ({
    id: p.id,
    name: p.name,
    price: String(p.price),
    depositEnabled: p.depositEnabled,
    depositType: p.depositType as "FIXED" | "PERCENTAGE" | null,
    depositValue: p.depositValue != null ? String(p.depositValue) : null,
  }))

  const invoiceProducts = rawProducts.map((p) => ({
    id: p.id,
    name: p.name,
    price: String(p.price),
  }))

  const rows: AllQuoteRow[] = quotes.map((q) => {
    const total = q.lines.reduce(
      (sum, l) => sum + lineTotal(String(l.unitPrice), l.quantity),
      0
    )
    const contact = q.contact
    const contactName =
      contact.firstName && contact.lastName
        ? `${contact.firstName} ${contact.lastName}`
        : contact.company ?? "—"

    return {
      id: q.id,
      number: q.number,
      title: q.title,
      status: q.status as AllQuoteRow["status"],
      issuedAt: q.issuedAt,
      validUntil: q.validUntil,
      total,
      createdAt: q.createdAt,
      contactId: q.contactId,
      contactName,
      dailyRate: q.dailyRate != null ? String(q.dailyRate) : null,
      vatMention: q.vatMention,
      vatTreatment: q.vatTreatment,
      lines: q.lines.map((l) => ({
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
                <BreadcrumbPage>Devis</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-4 p-6 pt-4">
        <div>
          <h1 className="text-[28px] font-light tracking-tight">Tous les devis</h1>
          <p className="text-[15px] text-muted-foreground mt-1">
            {rows.length} devis au total
          </p>
        </div>
        <AllQuotesTable quotes={rows} products={products} invoiceProducts={invoiceProducts} />
      </div>
    </SidebarInset>
  )
}
