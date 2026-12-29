// Squelette affiché pendant le premier chargement d'une page. Il n'apparaît
// qu'après un court délai (animation CSS) : les chargements locaux, quasi
// instantanés, ne provoquent pas de clignotement.
import { SidebarInset } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"

export function PageLoading() {
  return (
    <SidebarInset>
      <div role="status" aria-live="polite" className="page-loading flex flex-1 flex-col">
        <span className="sr-only">Chargement…</span>
        <div className="flex h-16 shrink-0 items-center gap-2 px-4">
          <Skeleton className="size-7" />
          <Skeleton className="h-4 w-40" />
        </div>
        <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-6 pt-2 pb-10 md:px-10">
          <Skeleton className="h-8 w-64" />
          <div className="grid gap-4 md:grid-cols-3">
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
          <Skeleton className="h-64" />
        </div>
      </div>
    </SidebarInset>
  )
}
