// Page /dashboard/contacts/[id]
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
import { getContactById } from "@/app/actions/contacts"
import { getContactDocuments } from "@/app/actions/documents"
import { getContactSpecifications } from "@/app/actions/specifications"
import { getContactProjects } from "@/app/actions/board"
import { getContactTasks } from "@/app/actions/tasks"
import { getContactQuotes } from "@/app/actions/quotes"
import { getContactInvoices } from "@/app/actions/invoices"
import { getAllProducts } from "@/app/actions/products"
import { getContactEmails, getContactReceivedEmails } from "@/app/actions/mail"
import { ContactDetailForm } from "@/components/contact-detail-form"
import { usePageData } from "@/lib/data"

const str = (n: number | null | undefined) => (n == null ? null : String(n))

export default function ContactPage() {
  const { id = "" } = useParams()
  const [searchParams] = useSearchParams()
  const tab = searchParams.get("tab") ?? undefined
  const data = usePageData(
    () =>
      Promise.all([
        getContactById(id),
        getContactDocuments(id),
        getContactQuotes(id),
        getContactInvoices(id),
        getAllProducts(),
        getContactEmails(id),
        getContactReceivedEmails(id),
        getContactSpecifications(id),
        getContactTasks(id),
        getContactProjects(id),
      ]),
    [id]
  )
  if (!data) return <PageLoading />
  const [contact, documents, quotes, invoices, products, emails, receivedEmails, specifications, tasks, projects] = data

  if (!contact) {
    notFound()
  }

  const serialized = contact

  const serializedQuotes = quotes.map((q) => ({
    id: q.id,
    number: q.number,
    title: q.title,
    status: q.status,
    contactId: q.contactId,
    issuedAt: q.issuedAt ?? q.createdAt,
    validUntil: q.validUntil,
    createdAt: q.createdAt,
    dailyRate: str(q.dailyRate),
    lines: q.lines.map((l) => ({
      id: l.id,
      label: l.label,
      unitPrice: String(l.unitPrice),
      quantity: l.quantity,
      productId: l.productId,
      vatRate: l.vatRate ?? null,
    })),
  }))

  const serializedProducts = products.map((p) => ({
    id: p.id,
    name: p.name,
    price: String(p.price),
    depositEnabled: p.depositEnabled,
    depositType: p.depositType as "FIXED" | "PERCENTAGE" | null,
    depositValue: str(p.depositValue),
  }))

  const serializedInvoices = invoices.map((inv) => ({
    id: inv.id,
    number: inv.number,
    title: inv.title,
    type: inv.type as "STANDARD" | "DEPOSIT" | "BALANCE" | "CREDIT_NOTE",
    status: inv.status as "DRAFT" | "SENT" | "PAID" | "OVERDUE" | "CANCELLED",
    vatMention: inv.vatMention,
    vatTreatment: inv.vatTreatment,
    contactId: inv.contactId,
    issuedAt: inv.issuedAt ?? inv.createdAt,
    createdAt: inv.createdAt,
    paidAt: inv.paidAt ?? null,
      paymentMethod: inv.paymentMethod ?? null,
    dueDate: inv.dueDate ?? null,
    quoteId: inv.quoteId,
    lines: inv.lines.map((l) => ({
      id: l.id,
      label: l.label,
      unitPrice: String(l.unitPrice),
      quantity: l.quantity,
      productId: l.productId,
      vatRate: l.vatRate ?? null,
    })),
  }))

  const invoiceProducts = products.map((p) => ({
    id: p.id,
    name: p.name,
    price: String(p.price),
  }))

  const serializedEmails = emails.map((e) => ({
    id: e.id,
    kind: e.kind,
    to: e.to,
    subject: e.subject,
    html: e.html,
    body: e.body,
    status: e.status,
    error: e.error,
    createdAt: e.createdAt,
  }))

  const serializedReceivedEmails = receivedEmails.map((e) => ({
    id: e.id,
    fromName: e.fromName,
    fromEmail: e.fromEmail,
    to: e.to,
    subject: e.subject,
    snippet: e.snippet,
    attachments: e.attachments,
    receivedAt: e.receivedAt,
  }))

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
                <BreadcrumbLink href="/dashboard/contacts">Contacts</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>
                  {[contact.firstName, contact.lastName].filter(Boolean).join(" ") || contact.company || "Contact"}
                </BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>
      <div className="flex flex-1 flex-col gap-4 p-4 pt-0">
        <ContactDetailForm
          key={id}
          contact={serialized}
          initialDocuments={documents}
          initialQuotes={serializedQuotes}
          initialInvoices={serializedInvoices}
          initialEmails={serializedEmails}
          initialReceivedEmails={serializedReceivedEmails}
          initialSpecifications={specifications}
          tasks={tasks}
          projects={projects}
          initialTab={tab}
          products={serializedProducts}
          invoiceProducts={invoiceProducts}
        />
      </div>
    </SidebarInset>
  )
}
