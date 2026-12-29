// Une colonne du tableau d'idées : ajout rapide, cartes, zone de dépôt.
import { useState, type DragEvent } from "react"
import { Archive, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Ellipsis, Pencil, Trash2 } from "lucide-react"
import { createCard, setCardArchived } from "@/app/actions/board"
import { CardMeta, ProjectDot } from "@/components/board/card-meta"
import { notifyError } from "@/components/error-notice"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import type { BoardCard, BoardColumn, BoardProject } from "@/lib/board"
import { cn } from "@/lib/utils"

const message = (err: unknown) => notifyError(err instanceof Error ? err.message : String(err))

function CardItem({
  card,
  project,
  column,
  columns,
  canStepUp,
  canStepDown,
  dragging,
  onOpen,
  onStep,
  onSend,
  onDragStart,
  onDragEnd,
}: {
  card: BoardCard
  project: BoardProject | undefined
  column: BoardColumn
  columns: BoardColumn[]
  canStepUp: boolean
  canStepDown: boolean
  dragging: boolean
  onOpen: () => void
  onStep: (step: -1 | 1) => void
  onSend: (columnId: string) => void
  onDragStart: () => void
  onDragEnd: () => void
}) {
  return (
    <div
      data-card-id={card.id}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move"
        e.dataTransfer.setData("text/plain", card.title)
        onDragStart()
      }}
      onDragEnd={onDragEnd}
      className={cn(
        "bg-card hover:border-input has-[[data-card-open]:focus-visible]:ring-ring/50 group relative cursor-grab rounded-xl border p-3 shadow-[0_1px_2px_rgb(60_50_30/0.05)] transition-[border-color,opacity] has-[[data-card-open]:focus-visible]:ring-[3px]",
        dragging && "opacity-40",
      )}
    >
      <div className="flex items-start gap-1">
        {/* Le bouton couvre toute la carte ; le menu passe au-dessus. */}
        <button
          type="button"
          data-card-open
          onClick={onOpen}
          className="min-w-0 flex-1 cursor-[inherit] text-left text-sm leading-snug break-words outline-none after:absolute after:inset-0 after:rounded-xl"
        >
          {card.title}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              data-card-menu
              aria-label={`Actions pour « ${card.title} »`}
              className="text-muted-foreground relative z-10 -mt-0.5 -mr-1"
            >
              <Ellipsis className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onSelect={onOpen}>
              <Pencil />
              Ouvrir
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {columns.length > 1 && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <ArrowRight className="size-4" />
                  Déplacer vers
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-72 max-w-64 overflow-y-auto">
                  {columns
                    .filter((c) => c.id !== column.id)
                    .map((c) => (
                      <DropdownMenuItem key={c.id} onSelect={() => onSend(c.id)}>
                        <span className="truncate">{c.name}</span>
                      </DropdownMenuItem>
                    ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            <DropdownMenuItem disabled={!canStepUp} onSelect={() => onStep(-1)}>
              <ArrowUp />
              Monter
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!canStepDown} onSelect={() => onStep(1)}>
              <ArrowDown />
              Descendre
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void setCardArchived(card.id, true).catch(message)}>
              <Archive />
              Archiver
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {project && (
        <p className="text-muted-foreground mt-1.5 flex items-center gap-1.5 text-xs">
          <ProjectDot color={project.color} />
          <span className="truncate">{project.name}</span>
        </p>
      )}
      <div className="mt-2">
        <CardMeta card={card} isDone={column.isDone} />
      </div>
    </div>
  )
}

function QuickAdd({ column, onAdd }: { column: BoardColumn; onAdd: (title: string) => Promise<unknown> }) {
  const [title, setTitle] = useState("")
  const [saving, setSaving] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim() || saving) return
    setSaving(true)
    try {
      await onAdd(title)
      setTitle("")
    } catch (err) {
      message(err)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        readOnly={saving}
        placeholder="Ajouter une carte…"
        aria-label={`Ajouter une carte dans « ${column.name} »`}
        maxLength={200}
        autoComplete="off"
        className="bg-card dark:bg-card h-8"
      />
    </form>
  )
}

export type CardDrop = { columnId: string; before: string | null }

export function BoardColumnView({
  column,
  columns,
  cards,
  projects,
  manual,
  filtered,
  newCardProject,
  draggingId,
  drop,
  onDragCard,
  onDropTarget,
  onDrop,
  onOpenCard,
  onStepCard,
  onSendCard,
  onCardAdded,
  onEdit,
  onShift,
  onDelete,
}: {
  column: BoardColumn
  columns: BoardColumn[]
  /** Cartes visibles, dans l'ordre d'affichage. */
  cards: BoardCard[]
  projects: Map<string, BoardProject>
  /** Tri manuel : on peut choisir la place d'une carte dans la colonne. */
  manual: boolean
  filtered: boolean
  newCardProject: string | null
  draggingId: string | null
  drop: CardDrop | null
  onDragCard: (id: string | null) => void
  onDropTarget: (drop: CardDrop | null) => void
  onDrop: () => void
  onOpenCard: (id: string) => void
  onStepCard: (id: string, step: -1 | 1) => void
  onSendCard: (id: string, columnId: string) => void
  onCardAdded: (id: string) => void
  onEdit: () => void
  onShift: (step: -1 | 1) => void
  onDelete: () => void
}) {
  const index = columns.findIndex((c) => c.id === column.id)
  const isTarget = drop?.columnId === column.id

  function handleDragOver(e: DragEvent<HTMLElement>) {
    if (!draggingId) return
    e.preventDefault()
    e.dataTransfer.dropEffect = "move"
    // Première carte dont le milieu est sous le pointeur : on se range devant.
    const below = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-card-id]")].find((el) => {
      const box = el.getBoundingClientRect()
      return el.dataset.cardId !== draggingId && e.clientY < box.top + box.height / 2
    })
    const before = (manual && below?.dataset.cardId) || null
    if (!isTarget || drop?.before !== before) onDropTarget({ columnId: column.id, before })
  }

  // Repère de dépôt entre deux cartes, sans les décaler.
  const line = <div aria-hidden className="bg-primary absolute inset-x-0 -top-[5px] h-0.5 rounded-full" />

  return (
    <section
      aria-label={column.name}
      onDragEnter={handleDragOver}
      onDragOver={handleDragOver}
      onDragLeave={(e) => {
        if (isTarget && !e.currentTarget.contains(e.relatedTarget as Node | null)) onDropTarget(null)
      }}
      onDrop={(e) => {
        if (!draggingId) return
        e.preventDefault()
        onDrop()
      }}
      className={cn(
        "bg-muted/40 flex max-h-full min-w-64 flex-1 basis-0 flex-col rounded-2xl border transition-colors",
        isTarget && "border-primary/50",
      )}
    >
      <header className="flex items-center gap-2 pt-2.5 pr-2 pl-4">
        <h2 className="min-w-0 truncate text-sm font-medium" title={column.name}>
          {column.name}
        </h2>
        <span className="text-muted-foreground text-xs tabular-nums">{cards.length}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label={`Actions pour la colonne « ${column.name} »`} className="text-muted-foreground ml-auto size-7">
              <Ellipsis className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil />
              Renommer
            </DropdownMenuItem>
            <DropdownMenuItem disabled={index === 0} onSelect={() => onShift(-1)}>
              <ArrowLeft />
              Déplacer à gauche
            </DropdownMenuItem>
            <DropdownMenuItem disabled={index === columns.length - 1} onSelect={() => onShift(1)}>
              <ArrowRight />
              Déplacer à droite
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={columns.length === 1} className="text-destructive focus:text-destructive" onSelect={onDelete}>
              <Trash2 className="text-destructive" />
              Supprimer
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div className="px-2.5 pt-2 pb-1">
        <QuickAdd column={column} onAdd={async (title) => onCardAdded(await createCard(column.id, title, newCardProject))} />
      </div>
      <div className="flex min-h-16 flex-col gap-2 overflow-y-auto overscroll-contain px-2.5 pt-1 pb-2.5">
        {cards.map((card, i) => (
          <div key={card.id} className="relative">
            {isTarget && drop.before === card.id && line}
            <CardItem
              card={card}
              project={card.projectId ? projects.get(card.projectId) : undefined}
              column={column}
              columns={columns}
              canStepUp={manual && i > 0}
              canStepDown={manual && i < cards.length - 1}
              dragging={card.id === draggingId}
              onOpen={() => onOpenCard(card.id)}
              onStep={(step) => onStepCard(card.id, step)}
              onSend={(columnId) => onSendCard(card.id, columnId)}
              onDragStart={() => onDragCard(card.id)}
              onDragEnd={() => onDragCard(null)}
            />
          </div>
        ))}
        {isTarget && manual && !drop.before && cards.length > 0 && <div className="relative">{line}</div>}
        {cards.length === 0 && (
          <p className="text-muted-foreground px-1.5 py-2 text-xs">{filtered ? "Aucune carte avec ce filtre" : "Aucune carte"}</p>
        )}
      </div>
    </section>
  )
}
