// Page introuvable et limite d'erreur des pages.
import { Component, type ReactNode } from "react"
import { Link, useLocation } from "react-router"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SidebarInset } from "@/components/ui/sidebar"
import { invalidate } from "@/lib/data"
import { logError } from "@/lib/log"
import { NotFoundError } from "@/shims/next-navigation"

/** `inset` : affichée dans la mise en page de l'application (à côté de la barre latérale). */
export function NotFound({ inset = false }: { inset?: boolean }) {
  const content = (
    <div className={`flex w-full flex-col items-center justify-center gap-3 p-10 text-center ${inset ? "flex-1" : "min-h-svh"}`}>
      <p className="text-muted-foreground text-5xl font-light">404</p>
      <h1 className="text-lg font-medium">Page introuvable</h1>
      <p className="text-muted-foreground max-w-md text-sm">
        Cet élément a peut-être été supprimé, ou le lien n'est plus valable.
      </p>
      <Button asChild variant="outline" className="mt-2">
        <Link to="/dashboard">Retour au tableau de bord</Link>
      </Button>
    </div>
  )
  return inset ? <SidebarInset>{content}</SidebarInset> : content
}

class Boundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  componentDidCatch(error: unknown) {
    if (!(error instanceof NotFoundError)) logError("page", error)
  }

  retry = () => {
    this.setState({ error: null })
    invalidate()
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    if (error instanceof NotFoundError) return <NotFound inset />
    return (
      <SidebarInset>
        <div role="alert" className="flex w-full flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
          <AlertTriangle className="text-destructive size-8" aria-hidden />
          <h2 className="text-lg font-semibold">Une erreur est survenue</h2>
          <p className="text-muted-foreground max-w-xl text-sm">
            {error instanceof Error ? error.message : String(error)}
          </p>
          <div className="mt-2 flex gap-2">
            <Button onClick={this.retry}>Réessayer</Button>
            <Button asChild variant="outline">
              <Link to="/dashboard">Tableau de bord</Link>
            </Button>
          </div>
        </div>
      </SidebarInset>
    )
  }
}

/** Réinitialise la limite d'erreur à chaque changement de page. */
export function RouteBoundary({ children }: { children: ReactNode }) {
  const location = useLocation()
  return <Boundary key={location.pathname}>{children}</Boundary>
}
