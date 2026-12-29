// Page /dashboard/contacts/[id]/documents/[docId]
import { PageLoading } from "@/components/page-loading"
import { useEffect } from "react"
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
import { getDocumentForViewer } from "@/app/actions/documents"
import { usePageData } from "@/lib/data"

export default function DocumentPage() {
  const { docId = "" } = useParams()
  const doc = usePageData(() => getDocumentForViewer(docId), [docId])

  // L'URL blob remplace l'URL présignée : libérée en quittant la page.
  const url = doc?.url
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url)
  }, [url])

  if (doc === undefined) return <PageLoading />

  if (!doc) {
    notFound()
  }

  const contactName =
    doc.contact.firstName && doc.contact.lastName
      ? `${doc.contact.firstName} ${doc.contact.lastName}`
      : doc.contact.company ?? "Contact"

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
                  <BreadcrumbLink href={`/dashboard/contacts/${doc.contact.id}`}>
                    {contactName}
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbPage className="max-w-[200px] truncate">
                    {doc.name}
                  </BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>
        </header>

        <div className="flex-1 min-h-0">
          {doc.contentType.startsWith("image/") ? (
            <div className="flex h-full items-center justify-center bg-muted/30 p-6">
              <img
                src={doc.url}
                alt={doc.name}
                className="max-h-full max-w-full object-contain rounded"
              />
            </div>
          ) : (
            <iframe
              src={doc.url}
              className="h-full w-full"
              title={doc.name}
            />
          )}
        </div>
      </SidebarInset>
  )
}
