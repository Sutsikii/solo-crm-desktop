// Page /dashboard/calendar
import { PageLoading } from "@/components/page-loading"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
} from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import { SidebarInset, SidebarTrigger } from "@/components/ui/sidebar"
import { getCalendarEvents } from "@/app/actions/calendar"
import { getTrackedPeriods } from "@/app/actions/urssaf"
import { buildUrssafEvents } from "@/lib/urssaf-events"
import { CalendarView } from "@/components/calendar-view"
import { usePageData } from "@/lib/data"

/** Échéances URSSAF de chaque année d'activité (même réglage que Suivi fiscal). */
async function getUrssafEvents() {
  const { settings, periods } = await getTrackedPeriods()
  return buildUrssafEvents(settings, periods)
}

export default function CalendarPage() {
  const events = usePageData(
    () => Promise.all([getCalendarEvents(), getUrssafEvents()]).then(([a, b]) => [...a, ...b]),
    []
  )
  if (!events) return <PageLoading />

  return (
    <SidebarInset>
      <header className="flex h-16 shrink-0 items-center gap-2 transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
        <div className="flex items-center gap-2 px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbPage>Calendrier</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>
      <div className="flex flex-col flex-1 p-4 pt-0 min-h-0">
        <CalendarView initialEvents={events} />
      </div>
    </SidebarInset>
  )
}
