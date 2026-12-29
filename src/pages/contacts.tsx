// Pages /dashboard/contacts, /dashboard/contacts/companies et /dashboard/contacts/individuals
import { PageLoading } from "@/components/page-loading"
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
import { CreateContactSheet } from "@/components/create-contact-sheet"
import { getAllContacts } from "@/app/actions/contacts"
import { DataTable } from "@/components/contacts-table/data-table"
import { usePageData } from "@/lib/data"
import type { ContactType } from "@/lib/enums"

const LABELS: Record<ContactType, string> = {
  COMPANY: "Entreprises",
  INDIVIDUAL: "Particuliers",
}

export default function ContactsPage({ type }: { type?: ContactType }) {
  const contacts = usePageData(() => getAllContacts(type), [type])
  if (!contacts) return <PageLoading />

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
                {type ? (
                  <>
                    <BreadcrumbItem>
                      <BreadcrumbLink href="/dashboard/contacts">Contacts</BreadcrumbLink>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator />
                    <BreadcrumbItem>
                      <BreadcrumbPage>{LABELS[type]}</BreadcrumbPage>
                    </BreadcrumbItem>
                  </>
                ) : (
                  <BreadcrumbItem>
                    <BreadcrumbPage>Contacts</BreadcrumbPage>
                  </BreadcrumbItem>
                )}
              </BreadcrumbList>
            </Breadcrumb>
          </div>
          <div className="ml-auto pr-4">
            {type ? <CreateContactSheet defaultType={type} /> : <CreateContactSheet />}
          </div>
        </header>
        <div className="flex flex-1 flex-col gap-4 p-4 pt-0">
          {type ? (
            <DataTable data={contacts} title={LABELS[type]} defaultType={type} />
          ) : (
            <DataTable data={contacts} />
          )}
        </div>
      </SidebarInset>
  )
}
