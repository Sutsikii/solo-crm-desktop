import { useState } from "react"
import { ArchiveRestore, Trash2 } from "lucide-react"
import { deleteCard, setCardArchived } from "@/app/actions/board"
import { ConfirmDeleteDialog } from "@/components/board/confirm-delete-dialog"
import { useAction } from "@/components/board/use-action"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import type { Board, BoardCard } from "@/lib/board"

/** Cartes archivées, les plus récentes d'abord. Une carte restaurée revient dans sa colonne. */
export function ArchiveDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const [deleting, setDeleting] = useState<BoardCard | null>(null)
  const { busy, error, run } = useAction()
  const cards = board.cards
    .filter((c) => c.archivedAt)
    .sort((a, b) => (b.archivedAt ?? "").localeCompare(a.archivedAt ?? ""))

  if (deleting) {
    return (
      <ConfirmDeleteDialog title="Supprimer cette carte ?" onConfirm={() => deleteCard(deleting.id)} onClose={() => setDeleting(null)}>
        « {deleting.title} » sera supprimée définitivement.
      </ConfirmDeleteDialog>
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Cartes archivées</DialogTitle>
          <DialogDescription>Une carte restaurée revient dans sa colonne.</DialogDescription>
        </DialogHeader>
        {cards.length === 0 && <p className="text-muted-foreground text-sm">Aucune carte archivée.</p>}
        <ul className="divide-border/70 divide-y">
          {cards.map((c) => {
            const project = board.projects.find((p) => p.id === c.projectId)
            const column = board.columns.find((k) => k.id === c.columnId)
            return (
              <li key={c.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{c.title}</p>
                  <p className="text-muted-foreground truncate text-xs">
                    {[column?.name, project && (project.archived ? `${project.name} (projet archivé)` : project.name)].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title="Restaurer"
                  aria-label={`Restaurer ${c.title}`}
                  disabled={busy}
                  onClick={() => run(() => setCardArchived(c.id, false))}
                >
                  <ArchiveRestore className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-destructive hover:text-destructive"
                  title="Supprimer"
                  aria-label={`Supprimer ${c.title}`}
                  onClick={() => setDeleting(c)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </li>
            )
          })}
        </ul>
        {error && <p className="text-destructive text-sm">{error}</p>}
      </DialogContent>
    </Dialog>
  )
}
