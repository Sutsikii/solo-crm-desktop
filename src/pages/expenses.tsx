// Dépenses et registre des achats : /dashboard/administratif/depenses?year=AAAA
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
import { getExpenseBook } from "@/app/actions/expenses"
import { ExpenseBook } from "@/components/expense-book"
import { usePageData } from "@/lib/data"

export default function ExpensesPage() {
  const [searchParams] = useSearchParams()
  const year = parseInt(searchParams.get("year") ?? "") || new Date().getFullYear()

  const book = usePageData(() => getExpenseBook(year), [year])
  if (!book) return <PageLoading />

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
                <BreadcrumbPage>Dépenses</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-4 p-6 pt-4">
        <ExpenseBook book={book} />
      </div>
    </SidebarInset>
  )
}
