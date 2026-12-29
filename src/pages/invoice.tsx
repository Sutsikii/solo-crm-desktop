// Page /dashboard/contacts/[id]/invoices/[invoiceId]
import { PageLoading } from "@/components/page-loading"
import { useParams, useSearchParams } from "react-router"
import { notFound } from "next/navigation"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import {
  SidebarInset,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { getInvoiceForViewer } from "@/app/actions/invoices"
import { getLinkedSpecifications } from "@/app/actions/specifications"
import { getAllProducts } from "@/app/actions/products"
import { InvoiceEditorPage } from "@/components/invoice-editor-page"
import { usePageData } from "@/lib/data"

export default function InvoicePage() {
  const { id = "", invoiceId = "" } = useParams()
  const [searchParams] = useSearchParams()
  const copie = searchParams.get("copie")
  const data = usePageData(
    () => Promise.all([getInvoiceForViewer(invoiceId), getAllProducts(), getLinkedSpecifications({ invoiceId })]),
    [invoiceId]
  )
  if (!data) return <PageLoading />
  const [result, products, specifications] = data

  if (!result) {
    notFound()
  }

  const { invoice, issuer } = result

  const contactName =
    invoice.contact.firstName && invoice.contact.lastName
      ? `${invoice.contact.firstName} ${invoice.contact.lastName}`
      : invoice.contact.company ?? "Contact"

  const serializedInvoice = {
    id: invoice.id,
    number: invoice.number,
    type: invoice.type,
    title: invoice.title,
    status: invoice.status as "DRAFT" | "SENT" | "PAID" | "OVERDUE" | "CANCELLED",
    vatMention: invoice.vatMention,
    vatTreatment: invoice.vatTreatment,
    contactId: invoice.contactId,
    issuedAt: invoice.issuedAt ?? invoice.createdAt,
    createdAt: invoice.createdAt,
    dueDate: invoice.dueDate ?? null,
    reminderCount: invoice.reminderCount ?? 0,
    operationNature: invoice.operationNature ?? null,
    deliveryAddress: invoice.deliveryAddress ?? null,
    deliveryPostalCode: invoice.deliveryPostalCode ?? null,
    deliveryCity: invoice.deliveryCity ?? null,
    deliveryCountry: invoice.deliveryCountry ?? null,
    recurringInvoiceId: invoice.recurringInvoiceId ?? null,
    creditedInvoice: invoice.creditedInvoice ?? null,
    lines: invoice.lines.map((l) => ({
      label: l.label,
      unitPrice: String(l.unitPrice),
      quantity: l.quantity,
      productId: l.productId,
      vatRate: l.vatRate ?? null,
    })),
  }

  const contact = {
    id: invoice.contact.id,
    firstName: invoice.contact.firstName,
    lastName: invoice.contact.lastName,
    company: invoice.contact.company,
    email: invoice.contact.email,
    phone: invoice.contact.phone,
    address: invoice.contact.address,
    postalCode: invoice.contact.postalCode ?? null,
    city: invoice.contact.city ?? null,
    country: invoice.contact.country ?? null,
    type: invoice.contact.type,
    siren: invoice.contact.siren ?? null,
    vatNumber: invoice.contact.vatNumber ?? null,
  }

  const serializedProducts = products.map((p) => ({
    id: p.id,
    name: p.name,
    price: String(p.price),
  }))

  return (
    <SidebarInset className="flex flex-col">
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
                <BreadcrumbLink href="/dashboard/contacts">Contacts</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbLink href={`/dashboard/contacts/${id}`}>
                  {contactName}
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>{invoice.number}</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>

      <div className="flex-1 min-h-0">
        <InvoiceEditorPage
          key={invoice.id}
          invoice={serializedInvoice}
          contact={contact}
          issuer={issuer}
          products={serializedProducts}
          specifications={specifications}
          duplicatedFrom={copie ?? null}
        />
      </div>
    </SidebarInset>
  )
}
