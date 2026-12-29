// Page /dashboard/contacts/[id]/specs/[specId]
import { PageLoading } from "@/components/page-loading"
import { useParams } from "react-router"
import { notFound } from "next/navigation"
import type { Block } from "@blocknote/core"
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
import { getSpecificationForEditor } from "@/app/actions/specifications"
import { SpecificationEditorPage } from "@/components/specification-editor-page"
import { usePageData } from "@/lib/data"

export default function SpecificationPage() {
  const { id = "", specId = "" } = useParams()
  const spec = usePageData(() => getSpecificationForEditor(specId), [specId])

  if (spec === undefined) return <PageLoading />

  if (!spec || spec.contactId !== id) {
    notFound()
  }

  const contactName =
    spec.contact.company ??
    ([spec.contact.firstName, spec.contact.lastName].filter(Boolean).join(" ") || "Contact")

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
                <BreadcrumbPage>{spec.title}</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>

      <div className="flex-1 min-h-0">
        <SpecificationEditorPage
          key={spec.id}
          spec={{
            id: spec.id,
            title: spec.title,
            content: (spec.content as Block[] | null) ?? null,
            markdown: spec.markdown,
            quoteId: spec.quoteId,
            invoiceId: spec.invoiceId,
            updatedAt: spec.updatedAt,
          }}
          contact={{ id: spec.contact.id, name: contactName }}
          quotes={spec.contact.quotes}
          invoices={spec.contact.invoices}
        />
      </div>
    </SidebarInset>
  )
}
