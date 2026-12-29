// Message d'erreur discret en bas de l'écran, pour les actions lancées hors
// d'un composant (téléchargements, voir desktop-bridge). Remplace window.alert.
import { useEffect, useState } from "react"
import { TriangleAlert, X } from "lucide-react"
import { Button } from "@/components/ui/button"

const EVENT = "solo-crm:error"

/** Affiche `message` dans la notification d'erreur de l'application. */
export function notifyError(message: string) {
  window.dispatchEvent(new CustomEvent<string>(EVENT, { detail: message }))
}

export function ErrorNotice() {
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onError = (e: Event) => {
      setMessage((e as CustomEvent<string>).detail)
      clearTimeout(timer)
      timer = setTimeout(() => setMessage(null), 8000)
    }
    window.addEventListener(EVENT, onError)
    return () => {
      window.removeEventListener(EVENT, onError)
      clearTimeout(timer)
    }
  }, [])

  if (!message) return null
  return (
    <div
      role="alert"
      className="bg-popover text-popover-foreground border-destructive/30 fixed bottom-4 left-1/2 z-50 flex max-w-md -translate-x-1/2 items-start gap-3 rounded-lg border p-3 pr-2 text-sm shadow-lg"
    >
      <TriangleAlert className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden />
      <p className="flex-1">{message}</p>
      <Button variant="ghost" size="icon" className="size-6" aria-label="Fermer" onClick={() => setMessage(null)}>
        <X className="size-3.5" />
      </Button>
    </div>
  )
}
