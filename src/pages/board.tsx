// Page /dashboard/idees : tableau d'idées. ?carte=<id> ouvre une carte (Ctrl+K,
// fiche contact), ?projet=<id> filtre sur un projet à l'arrivée.
import { useSearchParams } from "react-router"
import { getBoard } from "@/app/actions/board"
import { getAllContacts } from "@/app/actions/contacts"
import { BoardView } from "@/components/board/board-view"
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
import { SidebarInset, SidebarTrigger } from "@/components/ui/sidebar"
import { contactLabel } from "@/lib/contact-label"
import { usePageData } from "@/lib/data"

export default function BoardPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const data = usePageData(() => Promise.all([getBoard(), getAllContacts()]), [])
  if (!data) return <PageLoading />
  const [board, rawContacts] = data
  const contacts = rawContacts
    .map((c) => ({ id: c.id, name: contactLabel(c) }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"))

  return (
    // Hauteur de la fenêtre : chaque colonne défile de son côté.
    <SidebarInset className="h-svh overflow-y-auto md:peer-data-[variant=inset]:h-[calc(100svh-1.25rem)]">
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
                <BreadcrumbPage>Idées</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 p-6 pt-2">
        <BoardView
          board={board}
          contacts={contacts}
          openCardId={searchParams.get("carte")}
          onOpenCard={(id) => setSearchParams(id ? { carte: id } : {}, { replace: true })}
          initialProject={searchParams.get("projet")}
        />
      </div>
    </SidebarInset>
  )
}
