// Page /dashboard
import { PageLoading } from "@/components/page-loading"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
} from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import {
  SidebarInset,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { CreateContactSheet } from "@/components/create-contact-sheet"
import { RecentActivity } from "@/components/recent-activity"
import { RecentContacts } from "@/components/recent-contacts"
import { RevenueStats } from "@/components/revenue-stats"
import { ReceivablesCard } from "@/components/receivables-card"
import { PendingQuotesCard } from "@/components/pending-quotes-card"
import { getPendingQuotes } from "@/app/actions/quotes"
import { getRecurringDrafts } from "@/app/actions/recurring"
import { RecurringDraftsCard } from "@/components/recurring-drafts-card"
import { getOpenTasks } from "@/app/actions/tasks"
import { getTrackedPeriods } from "@/app/actions/urssaf"
import { pendingDeclarations } from "@/lib/urssaf-declarations"
import { UrssafCard } from "@/components/urssaf-card"
import { TasksCard } from "@/components/contact-tasks"
import { usePageData } from "@/lib/data"
import { getReceivables, getRevenueSummary } from "@/app/actions/invoices"
import { getRecentActivity } from "@/app/actions/activity"
import { getRecentContacts } from "@/app/actions/contacts"
import { getCompanySettings } from "@/app/actions/settings"
import { getFiscalSettings } from "@/app/actions/fiscal"
import { getAppConfig } from "@/app/actions/config"
import { FirstStepsCard } from "@/components/first-steps-card"
import { firstSteps } from "@/lib/first-steps"

async function getFirstSteps() {
  const [company, fiscal, config] = await Promise.all([getCompanySettings(), getFiscalSettings(), getAppConfig()])
  return firstSteps({
    companyName: company?.name,
    siret: company?.siret,
    fiscalSaved: fiscal !== null,
    mailReady: Boolean(config.values.GMAIL_USER) && config.gmailPasswordSet,
  })
}

export default function Page() {
  // Les blocs sont rendus ensemble, comme la page serveur.
  const data = usePageData(
    () => Promise.all([getRevenueSummary(), getRecentActivity(10), getRecentContacts(), getReceivables(), getPendingQuotes(), getOpenTasks(), getRecurringDrafts(), getTrackedPeriods({ recentOnly: true }), getFirstSteps()]),
    []
  )
  if (!data) return <PageLoading />
  const [stats, activity, contacts, receivables, pendingQuotes, tasks, recurringDrafts, urssaf, steps] = data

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
                  <BreadcrumbPage>Tableau de bord</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>
          <div className="ml-auto pr-4">
            <CreateContactSheet />
          </div>
        </header>
        <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-6 pt-2 pb-10 md:px-10">
          <div>
            <h1 className="text-[28px] font-light tracking-tight">Tableau de bord</h1>
            <p className="text-muted-foreground mt-1 text-[15px] first-letter:uppercase">
              {new Intl.DateTimeFormat("fr-FR", { dateStyle: "full" }).format(new Date())}
            </p>
          </div>
          <FirstStepsCard steps={steps} />
          <RevenueStats stats={stats} />
          <UrssafCard items={pendingDeclarations(urssaf.periods)} />
          <TasksCard items={tasks} />
          <RecurringDraftsCard items={recurringDrafts} />
          <ReceivablesCard items={receivables} />
          <PendingQuotesCard items={pendingQuotes} />
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <RecentActivity items={activity} />
            <RecentContacts contacts={contacts} />
          </div>
        </div>
      </SidebarInset>
  )
}
