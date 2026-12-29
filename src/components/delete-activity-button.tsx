import { useState } from "react"
import { Loader2, Trash2 } from "lucide-react"
import { deleteContactEvent } from "@/app/actions/contacts"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * Petite corbeille qui supprime une activité (note, e-mail, changement de statut)
 * après confirmation. `label` décrit l'activité dans la fenêtre de confirmation.
 */
export function DeleteActivityButton({
  eventId,
  label,
  preview,
  className = "",
  onDeleted,
}: {
  eventId: string
  label: string
  preview?: string | null
  className?: string
  onDeleted?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState("")

  async function handleDelete() {
    setDeleting(true)
    setError("")
    try {
      await deleteContactEvent(eventId)
      setOpen(false)
      onDeleted?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Une erreur est survenue")
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <button
        type="button"
        title="Supprimer cette activité"
        aria-label="Supprimer cette activité"
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setError("")
          setOpen(true)
        }}
        className={`text-muted-foreground/70 hover:text-destructive hover:bg-destructive/10 focus-visible:ring-ring inline-flex size-6 shrink-0 items-center justify-center rounded-md transition focus-visible:ring-2 focus-visible:outline-none ${className}`}
      >
        <Trash2 className="size-3.5" />
      </button>
      <Dialog open={open} onOpenChange={(o) => !deleting && setOpen(o)}>
        <DialogContent onClick={(e) => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle>Supprimer cette activité ?</DialogTitle>
            <DialogDescription>
              « {label} » sera retirée de l’historique du contact. Cette action est irréversible.
            </DialogDescription>
          </DialogHeader>
          {preview && (
            <p className="bg-muted text-muted-foreground line-clamp-4 rounded-lg px-3 py-2 text-[13px] whitespace-pre-wrap">
              {preview}
            </p>
          )}
          {error && <p className="text-destructive text-sm">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={deleting}>
              Annuler
            </Button>
            <Button type="button" variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Trash2 className="mr-2 size-4" />}
              {deleting ? "Suppression..." : "Supprimer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
