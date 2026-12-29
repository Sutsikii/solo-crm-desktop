// Tableau d'idées : barre de filtres, colonnes et déplacement des cartes.
import { useState } from "react"
import { Archive, Columns3, FolderKanban, Search, X } from "lucide-react"
import { moveCardTo, reorderColumns } from "@/app/actions/board"
import { ArchiveDialog } from "@/components/board/archive-dialog"
import { BoardColumnView, type CardDrop } from "@/components/board/board-column"
import { CardDialog } from "@/components/board/card-dialog"
import { ProjectDot } from "@/components/board/card-meta"
import { ColumnDialog, DeleteColumnDialog } from "@/components/board/column-dialogs"
import { ProjectsDialog, type ContactOption } from "@/components/board/projects-dialog"
import { notifyError } from "@/components/error-notice"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  ALL_PROJECTS,
  DEFAULT_VIEW,
  dropTarget,
  filterCards,
  moveCard,
  NO_PROJECT,
  parseView,
  projectsOfKind,
  shiftColumn,
  sortCards,
  SORTS,
  stepTarget,
  validView,
  type Board,
  type BoardCard,
  type BoardColumn,
  type BoardSort,
  type BoardView as View,
} from "@/lib/board"
import { cn } from "@/lib/utils"

const VIEW_KEY = "solo-crm.board-view"

const KINDS: { value: View["kind"]; label: string }[] = [
  { value: "ALL", label: "Tout" },
  { value: "PERSONAL", label: "Perso" },
  { value: "CLIENT", label: "Client" },
]

type OpenDialog = { type: "projects" | "archive" | "new-column" } | { type: "edit-column" | "delete-column"; column: BoardColumn }

/** Après un déplacement au clavier, le focus suit la carte (le menu l'a rendu entre-temps). */
function focusCardMenu(id: string) {
  setTimeout(() => document.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(id)}"] [data-card-menu]`)?.focus(), 50)
}

export function BoardView({
  board: saved,
  contacts,
  openCardId,
  onOpenCard,
  initialProject,
}: {
  board: Board
  contacts: ContactOption[]
  openCardId: string | null
  onOpenCard: (id: string | null) => void
  /** Projet à montrer à l'arrivée (lien depuis une fiche contact). */
  initialProject: string | null
}) {
  const [storedView, setStoredView] = useState<View>(() => {
    const view = parseView(localStorage.getItem(VIEW_KEY))
    return initialProject ? { ...view, kind: "ALL", project: initialProject } : view
  })
  const [query, setQuery] = useState("")
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [drop, setDrop] = useState<CardDrop | null>(null)
  const [announcement, setAnnouncement] = useState("")
  const [addedId, setAddedId] = useState<string | null>(null)
  // Cartes déplacées, affichées tout de suite en attendant la relecture de la base.
  const [moved, setMoved] = useState<{ from: Board; cards: BoardCard[] } | null>(null)

  const board = moved?.from === saved ? { ...saved, cards: moved.cards } : saved
  const view = validView(storedView, board.projects)
  const visible = filterCards(board, view, query)
  const projects = new Map(board.projects.map((p) => [p.id, p]))
  const archivedCount = board.cards.filter((c) => c.archivedAt).length
  const filtered = view.kind !== "ALL" || view.project !== ALL_PROJECTS || query.trim() !== ""
  const openCard = board.cards.find((c) => c.id === openCardId)
  // Carte qu'on vient d'ajouter mais que le filtre ou la recherche ne montre pas.
  const hiddenCard = visible.some((c) => c.id === addedId) ? undefined : board.cards.find((c) => c.id === addedId && !c.archivedAt)

  function updateView(patch: Partial<View>) {
    const next = validView({ ...view, ...patch }, board.projects)
    setStoredView(next)
    localStorage.setItem(VIEW_KEY, JSON.stringify(next))
  }

  function showAll() {
    updateView({ kind: DEFAULT_VIEW.kind, project: DEFAULT_VIEW.project })
    setQuery("")
  }

  const inColumn = (columnId: string) => sortCards(visible.filter((c) => c.columnId === columnId), view.sort)

  async function move(id: string, columnId: string, before: string | null) {
    const cards = moveCard(board.cards, id, columnId, before)
    if (cards === board.cards) return
    setMoved({ from: saved, cards })
    const title = board.cards.find((c) => c.id === id)?.title
    setAnnouncement(`« ${title} » : ${board.columns.find((c) => c.id === columnId)?.name}`)
    try {
      await moveCardTo(id, columnId, before)
    } catch (err) {
      setMoved(null)
      notifyError(err instanceof Error ? err.message : String(err))
    }
  }

  /** Vers une autre colonne sans place précise : en haut, là où on la voit. */
  function send(id: string, columnId: string) {
    return move(id, columnId, board.cards.find((c) => c.columnId === columnId && c.id !== id)?.id ?? null)
  }

  function handleDrop() {
    const card = board.cards.find((c) => c.id === draggingId)
    if (card && drop) {
      if (view.sort === "manual") {
        void move(card.id, drop.columnId, dropTarget(board.cards, visible, card.id, drop.columnId, drop.before))
      } else if (card.columnId !== drop.columnId) {
        void send(card.id, drop.columnId)
      }
    }
    setDraggingId(null)
    setDrop(null)
  }

  function step(id: string, columnId: string, direction: -1 | 1) {
    const before = stepTarget(inColumn(columnId), id, direction)
    if (before === undefined) return
    void move(id, columnId, dropTarget(board.cards, visible, id, columnId, before))
    focusCardMenu(id)
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div>
          <h1 className="text-[28px] font-light tracking-tight">Idées</h1>
          <p className="text-muted-foreground mt-1 text-[15px]">Vos idées en attente, suivies jusqu&apos;à ce qu&apos;elles soient faites.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setDialog({ type: "archive" })}>
            <Archive className="size-4" />
            Archives{archivedCount > 0 && ` (${archivedCount})`}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setDialog({ type: "new-column" })}>
            <Columns3 className="size-4" />
            Ajouter une colonne
          </Button>
          <Button size="sm" onClick={() => setDialog({ type: "projects" })}>
            <FolderKanban className="size-4" />
            Projets
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Type de projet" className="bg-muted flex rounded-[10px] p-0.5">
          {KINDS.map((k) => (
            <button
              key={k.value}
              type="button"
              aria-pressed={view.kind === k.value}
              onClick={() => updateView({ kind: k.value })}
              className={cn(
                "focus-visible:ring-ring/50 h-8 rounded-lg px-3 text-sm transition-colors outline-none focus-visible:ring-[3px]",
                view.kind === k.value ? "bg-background shadow-xs" : "hover:bg-background/50",
              )}
            >
              {k.label}
            </button>
          ))}
        </div>
        <Select value={view.project} onValueChange={(project) => updateView({ project })}>
          <SelectTrigger className="max-w-56 min-w-44" aria-label="Projet">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_PROJECTS}>Tous les projets</SelectItem>
            {view.kind === "ALL" && <SelectItem value={NO_PROJECT}>Sans projet</SelectItem>}
            {projectsOfKind(board.projects, view.kind).map((p) => (
              <SelectItem key={p.id} value={p.id}>
                <ProjectDot color={p.color} />
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={view.sort} onValueChange={(sort) => updateView({ sort: sort as BoardSort })}>
          <SelectTrigger className="min-w-40" aria-label="Tri">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative min-w-48 flex-1 sm:max-w-72">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" aria-hidden />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher une carte"
            aria-label="Rechercher une carte"
            autoComplete="off"
            className="pl-9"
          />
        </div>
        {filtered && (
          <Button variant="ghost" size="sm" onClick={showAll}>
            Tout afficher
          </Button>
        )}
      </div>

      {hiddenCard && (
        <div role="status" className="bg-muted flex items-center gap-3 rounded-xl px-4 py-2 text-sm">
          <p className="min-w-0 flex-1">« {hiddenCard.title} » est ajoutée, mais le filtre en cours la masque.</p>
          <Button variant="outline" size="sm" onClick={showAll}>
            Tout afficher
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Fermer" onClick={() => setAddedId(null)}>
            <X className="size-3.5" />
          </Button>
        </div>
      )}

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {/* p-1/-m-1 : place pour l'anneau de focus au bord de la zone qui défile. */}
      <div className="-m-1 flex min-h-64 flex-1 items-start gap-3 overflow-x-auto p-1">
        {board.columns.map((column) => (
          <BoardColumnView
            key={column.id}
            column={column}
            columns={board.columns}
            cards={inColumn(column.id)}
            projects={projects}
            manual={view.sort === "manual"}
            filtered={filtered}
            newCardProject={projects.has(view.project) ? view.project : null}
            draggingId={draggingId}
            drop={drop}
            onDragCard={(id) => {
              setDraggingId(id)
              setDrop(null)
            }}
            onDropTarget={setDrop}
            onDrop={handleDrop}
            onOpenCard={onOpenCard}
            onStepCard={(id, direction) => step(id, column.id, direction)}
            onSendCard={(id, columnId) => {
              void send(id, columnId)
              focusCardMenu(id)
            }}
            onCardAdded={setAddedId}
            onEdit={() => setDialog({ type: "edit-column", column })}
            onShift={(direction) =>
              void reorderColumns(shiftColumn(board.columns, column.id, direction)).catch((err) =>
                notifyError(err instanceof Error ? err.message : String(err)),
              )
            }
            onDelete={() => setDialog({ type: "delete-column", column })}
          />
        ))}
      </div>

      {openCard && (
        <CardDialog
          key={openCard.id}
          card={openCard}
          columnName={board.columns.find((c) => c.id === openCard.columnId)?.name ?? ""}
          projects={board.projects}
          onClose={() => onOpenCard(null)}
        />
      )}
      {dialog?.type === "projects" && <ProjectsDialog board={board} contacts={contacts} onClose={() => setDialog(null)} />}
      {dialog?.type === "archive" && <ArchiveDialog board={board} onClose={() => setDialog(null)} />}
      {dialog?.type === "new-column" && <ColumnDialog column={null} onClose={() => setDialog(null)} />}
      {dialog?.type === "edit-column" && <ColumnDialog column={dialog.column} onClose={() => setDialog(null)} />}
      {dialog?.type === "delete-column" && (
        <DeleteColumnDialog
          column={dialog.column}
          others={board.columns.filter((c) => c.id !== dialog.column.id)}
          cardCount={board.cards.filter((c) => c.columnId === dialog.column.id).length}
          archivedCount={board.cards.filter((c) => c.columnId === dialog.column.id && c.archivedAt).length}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  )
}
