// Mise en page de l'application : barre latérale, page courante, assistant.
import { Suspense, useEffect } from "react"
import { Outlet } from "react-router"
import { PageLoading } from "@/components/page-loading"
import { AppSidebar } from "@/components/app-sidebar"
import { SidebarProvider } from "@/components/ui/sidebar"
import { RouteBoundary } from "@/pages/not-found"
import { useSession } from "@/lib/auth-client"
import { UpdateNotifier } from "@/components/update-notifier"
import { ErrorNotice } from "@/components/error-notice"
import { AssistantPanel } from "@/components/assistant/assistant-panel"
import { QuickIdea } from "@/components/board/quick-idea"
import { logStartup } from "@/lib/log"
import { startPaperlessRenderer } from "@/lib/paperless-sync"
import { startRecurringRunner } from "@/lib/recurring-runner"

export default function MainLayout() {
  const { data: session } = useSession()
  useEffect(() => logStartup(), [])
  // Synchro Paperless : PDF des documents émis rendus ici, envoyés par le backend.
  useEffect(() => startPaperlessRenderer(), [])
  // Factures récurrentes : brouillons des échéances arrivées.
  useEffect(() => startRecurringRunner(), [])

  return (
    <SidebarProvider>
      <AppSidebar variant="inset" isAdmin={session?.user.role === "ADMIN"} />
      <RouteBoundary>
        <Suspense fallback={<PageLoading />}>
          <Outlet />
        </Suspense>
      </RouteBoundary>
      <AssistantPanel />
      <QuickIdea />
      <UpdateNotifier />
      <ErrorNotice />
    </SidebarProvider>
  )
}
