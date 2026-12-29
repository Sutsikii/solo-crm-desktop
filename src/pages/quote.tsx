// Page /dashboard/contacts/[id]/quotes/[quoteId]
import { PageLoading } from "@/components/page-loading"
import { useParams } from "react-router"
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
import { getQuoteForViewer } from "@/app/actions/quotes"
import { getLinkedSpecifications } from "@/app/actions/specifications"
import { getAllProducts } from "@/app/actions/products"
import { QuoteEditorPage } from "@/components/quote-editor-page"
import { usePageData } from "@/lib/data"

export default function QuotePage() {
  const { id = "", quoteId = "" } = useParams()
  const data = usePageData(
    () => Promise.all([getQuoteForViewer(quoteId), getAllProducts(), getLinkedSpecifications({ quoteId })]),
    [quoteId]
  )
  if (!data) return <PageLoading />
  const [result, products, specifications] = data

  if (!result) {
    notFound()
  }

  const { quote, issuer, invoices, defaults } = result

  const contactName =
    quote.contact.firstName && quote.contact.lastName
      ? `${quote.contact.firstName} ${quote.contact.lastName}`
      : quote.contact.company ?? "Contact"

  const serializedQuote = {
    id: quote.id,
    number: quote.number,
    title: quote.title,
    status: quote.status,
    contactId: quote.contactId,
    issuedAt: quote.issuedAt ?? quote.createdAt,
    createdAt: quote.createdAt,
    dailyRate: quote.dailyRate != null ? String(quote.dailyRate) : null,
    validUntil: quote.validUntil,
    vatMention: !!quote.vatMention,
    vatTreatment: quote.vatTreatment,
    paymentTerms: quote.paymentTerms,
    executionDelay: quote.executionDelay,
    notes: quote.notes,
    sentAt: quote.sentAt,
    acceptedAt: quote.acceptedAt,
    rejectedAt: quote.rejectedAt,
    reminderCount: quote.reminderCount ?? 0,
    lastReminderAt: quote.lastReminderAt,
    lines: quote.lines.map((l) => ({
      label: l.label,
      unitPrice: String(l.unitPrice),
      quantity: l.quantity,
      productId: l.productId,
      vatRate: l.vatRate ?? null,
    })),
  }

  const contact = {
    id: quote.contact.id,
    firstName: quote.contact.firstName,
    lastName: quote.contact.lastName,
    company: quote.contact.company,
    email: quote.contact.email,
    phone: quote.contact.phone,
    address: quote.contact.address,
    postalCode: quote.contact.postalCode ?? null,
    city: quote.contact.city ?? null,
    country: quote.contact.country ?? null,
    type: quote.contact.type,
    siren: quote.contact.siren ?? null,
    vatNumber: quote.contact.vatNumber ?? null,
  }

  const serializedProducts = products.map((p) => ({
    id: p.id,
    name: p.name,
    price: String(p.price),
    depositEnabled: p.depositEnabled,
    depositType: p.depositType as "FIXED" | "PERCENTAGE" | null,
    depositValue: p.depositValue != null ? String(p.depositValue) : null,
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
                  <BreadcrumbPage>{quote.number}</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>
        </header>

        <div className="flex-1 min-h-0">
          <QuoteEditorPage
            key={quote.id}
            quote={serializedQuote}
            contact={contact}
            issuer={issuer}
            products={serializedProducts}
            specifications={specifications}
            invoices={invoices}
            defaults={defaults}
          />
        </div>
      </SidebarInset>
  )
}
