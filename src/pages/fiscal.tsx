// Page /dashboard/administratif/fiscal
import { PageLoading } from "@/components/page-loading"
import { useSearchParams } from "react-router"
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
import {
  getFiscalSettings,
  getPaidInvoiceEntries,
  getYearlyTotals,
} from "@/app/actions/fiscal"
import { getUrssafDeclarations, toUrssafSettings } from "@/app/actions/urssaf"
import { FiscalTracker } from "@/components/fiscal-tracker"
import { usePageData } from "@/lib/data"

export default function FiscalPage() {
  const [searchParams] = useSearchParams()
  const yearStr = searchParams.get("year")
  const year = parseInt(yearStr ?? "") || new Date().getFullYear()

  const data = usePageData(
    () =>
      Promise.all([
        getFiscalSettings(),
        getPaidInvoiceEntries(year),
        getYearlyTotals(),
        getUrssafDeclarations(),
      ]),
    [year]
  )
  if (!data) return <PageLoading />
  const [settings, entries, yearlyTotals, declarations] = data
  const previousYearTotal = yearlyTotals.find((t) => t.year === year - 1)?.total ?? 0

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
                <BreadcrumbLink href="/dashboard/administratif/devis">Administratif</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>Suivi fiscal</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-4 p-6 pt-4">
        <FiscalTracker
          key={year}
          year={year}
          yearlyTotals={yearlyTotals}
          entries={entries}
          previousYearTotal={previousYearTotal}
          settings={toUrssafSettings(settings)}
          declarations={declarations}
        />
      </div>
    </SidebarInset>
  )
}
