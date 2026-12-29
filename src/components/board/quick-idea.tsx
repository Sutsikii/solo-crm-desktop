// Noter une idée depuis n'importe quelle page : Ctrl+M (ou le « + » du menu) ouvre
// un champ, Entrée range la carte dans la première colonne du tableau d'idées.
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { CircleCheck, X } from "lucide-react"
import { createCard, getBoard } from "@/app/actions/board"
import { useAction } from "@/components/board/use-action"
import { PLATFORM } from "@/lib/platform"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"

// Pas Ctrl+I ni Ctrl+E : l'éditeur de cahiers des charges s'en sert (italique, code).
const SHORTCUT = "m"
// Sur Mac, ⌘M réduit la fenêtre (menu du système) : c'est bien la touche Contrôle.
export const QUICK_IDEA_LABEL = PLATFORM === "macos" ? "⌃M" : "Ctrl+M"
const EVENT = "solo-crm:quick-idea"

/** Ouvre le champ « Noter une idée ». */
export function openQuickIdea() {
  window.dispatchEvent(new Event(EVENT))
}

type Added = { id: string; title: string; column: string }

function AddedNotice({ added, onClose }: { added: Added; onClose: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onClose, 5000)
    return () => clearTimeout(timer)
  }, [onClose])
  return (
    <div
      role="status"
      className="bg-popover text-popover-foreground fixed bottom-4 left-1/2 z-50 flex w-max max-w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 items-center gap-3 rounded-lg border p-2 pl-3 text-sm shadow-lg"
    >
      <CircleCheck className="size-4 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden />
      <p className="min-w-0 truncate">
        Idée notée dans « {added.column} »
      </p>
      <Button asChild variant="outline" size="sm">
        <Link href={`/dashboard/idees?carte=${added.id}`} onClick={onClose} aria-label={`Ouvrir « ${added.title} »`}>
          Ouvrir
        </Link>
      </Button>
      <Button variant="ghost" size="icon-xs" aria-label="Fermer" onClick={onClose}>
        <X className="size-3.5" />
      </Button>
    </div>
  )
}

export function QuickIdea() {
  const [open, setOpen] = useState(false)
  // Gardé si on ferme sans valider : l'idée est encore là à la réouverture.
  const [title, setTitle] = useState("")
  const [added, setAdded] = useState<Added | null>(null)
  // Champ où l'on écrivait avant : on y revient à la fermeture.
  const previousFocus = useRef<HTMLElement | null>(null)
  const { busy, error, run } = useAction()
  const dismiss = useCallback(() => setAdded(null), [])

  useEffect(() => {
    const show = () => {
      const active = document.activeElement as HTMLElement | null
      // Champ déjà ouvert : garder l'élément d'origine.
      if (!active?.closest("[data-quick-idea]")) previousFocus.current = active
      setOpen(true)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === SHORTCUT) {
        e.preventDefault()
        show()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    window.addEventListener(EVENT, show)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener(EVENT, show)
    }
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim() || busy) return
    await run(async () => {
      const [column] = (await getBoard()).columns
      const id = await createCard(column.id, title, null)
      setAdded({ id, title: title.trim(), column: column.name })
      setTitle("")
      setOpen(false)
    })
  }

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          data-quick-idea
          className="sm:max-w-md"
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            previousFocus.current?.focus()
          }}
        >
          <form onSubmit={submit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Noter une idée</DialogTitle>
              <DialogDescription>Elle va dans la première colonne du tableau, sans quitter cette page.</DialogDescription>
            </DialogHeader>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              readOnly={busy}
              maxLength={200}
              autoComplete="off"
              placeholder="Votre idée, puis Entrée"
              aria-label="Votre idée"
            />
            {error && <p className="text-destructive text-sm">{error}</p>}
            <DialogFooter>
              <Button type="submit" disabled={busy || !title.trim()}>
                Noter
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {added && <AddedNotice key={added.id} added={added} onClose={dismiss} />}
    </>
  )
}
