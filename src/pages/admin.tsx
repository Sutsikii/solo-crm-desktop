// Page /dashboard/admin et /dashboard/admin/mail
import { PageLoading } from "@/components/page-loading"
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
import { SidebarInset, SidebarTrigger } from "@/components/ui/sidebar"
import { AdminDbTools } from "@/components/admin-db-tools"
import { AdminBackupTools } from "@/components/admin-backup-tools"
import { AdminMailTools } from "@/components/admin-mail-tools"
import { getAllReceivedEmails, getEmailLogs, getEmailQuota } from "@/app/actions/mail"
import { call, usePageData } from "@/lib/data"

const checkAdmin = () => call<boolean>("is_admin")

export function AdminPage() {
  const ok = usePageData(checkAdmin, [])
  if (ok === undefined) return <PageLoading />
  if (!ok) notFound()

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
                <BreadcrumbPage>Administration</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-6 p-6 pt-4">
        <div>
          <h1 className="text-[28px] font-light tracking-tight">Administration</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Sauvegarde et migration de la base de données. Réservé aux
            administrateurs.
          </p>
        </div>
        <Separator />
        <AdminBackupTools />
        <AdminDbTools />
      </div>
    </SidebarInset>
  )
}

export function AdminMailPage() {
  const data = usePageData(async () => {
    if (!(await checkAdmin())) return null
    return Promise.all([getEmailLogs(), getAllReceivedEmails(), getEmailQuota()])
  }, [])
  if (data === undefined) return <PageLoading />
  if (data === null) notFound()
  const [logs, received, quota] = data

  // Hauteur fixée à la fenêtre : le visionneur défile à l'intérieur, jamais la page
  return (
    <SidebarInset className="h-svh overflow-hidden md:peer-data-[variant=inset]:h-[calc(100svh-1.25rem)]">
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
                <BreadcrumbLink href="/dashboard/admin">Administration</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>Mails</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col px-6 pb-6">
        <AdminMailTools
          quota={quota}
          received={received.map((m) => ({
            id: m.id,
            fromName: m.fromName,
            fromEmail: m.fromEmail,
            to: m.to,
            subject: m.subject,
            snippet: m.snippet,
            attachments: m.attachments,
            receivedAt: m.receivedAt,
            contact: m.contact,
          }))}
          logs={logs.map((l) => ({
            id: l.id,
            kind: l.kind,
            to: l.to,
            subject: l.subject,
            html: l.html,
            body: l.body,
            status: l.status,
            error: l.error,
            createdAt: l.createdAt,
          }))}
        />
      </div>
    </SidebarInset>
  )
}
