// Détails d'une carte du tableau d'idées, partagés par le tableau et la fiche contact.
import { CalendarDays, ChevronDown, ChevronUp, Equal, SquareCheck } from "lucide-react"
import { checklistProgress, PRIORITIES, PROJECT_COLORS, type BoardCard, type Priority, type ProjectColor } from "@/lib/board"
import { dayKey } from "@/lib/quote-terms"
import { taskDueClass, taskDueLabel, taskDueState } from "@/lib/tasks"
import { cn } from "@/lib/utils"

export function ProjectDot({ color, className }: { color: ProjectColor; className?: string }) {
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-full", PROJECT_COLORS[color].dot, className)} />
}

const PRIORITY_STYLE: Record<Priority, { icon: typeof Equal; className: string }> = {
  HIGH: { icon: ChevronUp, className: "text-orange-700 dark:text-orange-400" },
  NORMAL: { icon: Equal, className: "text-muted-foreground" },
  LOW: { icon: ChevronDown, className: "text-muted-foreground" },
}

const shortDay = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" })

/** Priorité, date limite et avancement de la liste à cocher. */
export function CardMeta({ card, isDone }: { card: BoardCard; isDone: boolean }) {
  const priority = PRIORITY_STYLE[card.priority]
  const { done, total } = checklistProgress(card.checklist)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span className={cn("inline-flex items-center gap-1", priority.className)} title="Priorité">
        <priority.icon className="size-3.5" aria-hidden />
        <span className="sr-only">Priorité </span>
        {PRIORITIES.find((p) => p.value === card.priority)?.label}
      </span>
      {card.dueDate && (
        <span
          className={cn("inline-flex items-center gap-1", taskDueClass(taskDueState(isDone, card.dueDate)))}
          title="Date limite"
        >
          <CalendarDays className="size-3.5" aria-hidden />
          {isDone ? shortDay.format(new Date(`${dayKey(card.dueDate)}T00:00:00Z`)) : taskDueLabel(card.dueDate)}
        </span>
      )}
      {total > 0 && (
        <span className="text-muted-foreground inline-flex items-center gap-1 tabular-nums" title="Liste à cocher">
          <SquareCheck className="size-3.5" aria-hidden />
          <span className="sr-only">Liste à cocher </span>
          {done}/{total}
        </span>
      )}
    </div>
  )
}
