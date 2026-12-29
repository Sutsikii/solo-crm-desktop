import { useState } from "react"
import Link from "next/link"
import { Check, ChevronDown, ChevronRight, Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { createTask, deleteTask, setTaskDone, updateTask, type Task } from "@/app/actions/tasks"
import { dueInputValue, summarizeTasks, taskDueClass, taskDueLabel } from "@/lib/tasks"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { cn } from "@/lib/utils"

function formatDay(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(new Date(iso))
}

/** Case à cocher ronde : cochée, la tâche est faite. */
export function TaskCheck({ done, pending, onToggle, label }: { done: boolean; pending?: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={label}
      disabled={pending}
      onClick={onToggle}
      className={cn(
        "flex size-[18px] shrink-0 items-center justify-center rounded-full border transition-colors",
        done
          ? "border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500"
          : "border-muted-foreground/40 hover:border-foreground/70 hover:bg-muted",
      )}
    >
      {pending ? <Loader2 className="size-3 animate-spin" /> : done ? <Check className="size-3" strokeWidth={3} /> : null}
    </button>
  )
}

/** Coche / décoche une tâche, avec un état visuel immédiat. */
export function useTaskToggle() {
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const [error, setError] = useState("")
  async function toggle(task: Task) {
    setError("")
    setPending((p) => ({ ...p, [task.id]: true }))
    try {
      await setTaskDone(task.id, !task.done)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPending((p) => {
        const { [task.id]: _, ...rest } = p
        return rest
      })
    }
  }
  return { pending, toggle, error }
}

export function TaskDue({ task, className }: { task: Task; className?: string }) {
  if (task.done) {
    return task.completedAt ? (
      <span className={cn("text-muted-foreground", className)}>Faite le {formatDay(task.completedAt)}</span>
    ) : null
  }
  const label = taskDueLabel(task.dueDate)
  if (!label) return null
  return <span className={cn(taskDueClass(task.dueState), className)}>{label}</span>
}

function TaskDialog({
  open,
  onOpenChange,
  task,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  task: Task
}) {
  const [title, setTitle] = useState(task.title)
  const [description, setDescription] = useState(task.description ?? "")
  const [dueDate, setDueDate] = useState(dueInputValue(task.dueDate))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError("")
    try {
      await updateTask(task.id, { title, description, dueDate })
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    setSaving(true)
    try {
      await deleteTask(task.id)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={save}>
          <DialogHeader>
            <DialogTitle>Modifier la tâche</DialogTitle>
            <DialogDescription>Titre, échéance et détails.</DialogDescription>
          </DialogHeader>
          <FieldGroup className="my-5">
            <Field>
              <FieldLabel htmlFor="task-title">Titre</FieldLabel>
              <Input id="task-title" value={title} onChange={(e) => setTitle(e.target.value)} autoComplete="off" required />
            </Field>
            <Field>
              <FieldLabel htmlFor="task-due">Échéance</FieldLabel>
              <Input id="task-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="task-description">Détails</FieldLabel>
              <Textarea
                id="task-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                autoComplete="off"
              />
            </Field>
          </FieldGroup>
          {error && <p className="text-destructive mb-3 text-sm">{error}</p>}
          <DialogFooter className="sm:justify-between">
            <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" onClick={remove} disabled={saving}>
              <Trash2 className="mr-1.5 size-3.5" />
              Supprimer
            </Button>
            <Button type="submit" disabled={saving || !title.trim()}>
              {saving && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Enregistrer
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function TaskItem({ task, pending, onToggle }: { task: Task; pending: boolean; onToggle: () => void }) {
  const [editing, setEditing] = useState(false)
  return (
    <li className="group flex items-start gap-3 py-2.5">
      <div className="pt-0.5">
        <TaskCheck done={task.done} pending={pending} onToggle={onToggle} label={task.done ? "Marquer à faire" : "Marquer comme faite"} />
      </div>
      <button type="button" onClick={() => setEditing(true)} className="min-w-0 flex-1 text-left">
        <p className={cn("text-sm", task.done && "text-muted-foreground line-through")}>{task.title}</p>
        {task.description && <p className="text-muted-foreground line-clamp-2 text-xs whitespace-pre-line">{task.description}</p>}
        <TaskDue task={task} className="text-xs" />
      </button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
        onClick={() => setEditing(true)}
        aria-label="Modifier la tâche"
      >
        <Pencil className="size-3.5" />
      </Button>
      {editing && <TaskDialog open={editing} onOpenChange={setEditing} task={task} />}
    </li>
  )
}

/** Saisie rapide : titre + échéance facultative, Entrée pour ajouter. */
function NewTaskForm({ contactId }: { contactId: string }) {
  const [title, setTitle] = useState("")
  const [dueDate, setDueDate] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  async function add(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim()) return
    setSaving(true)
    setError("")
    try {
      await createTask(contactId, { title, dueDate })
      setTitle("")
      setDueDate("")
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={add} className="space-y-1.5">
      <div className="flex flex-wrap gap-2">
        <Input
          placeholder="Nouvelle tâche (ex. rappeler pour le devis)"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          autoComplete="off"
          className="min-w-[12rem] flex-1"
        />
        <Input
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          aria-label="Échéance"
          className="w-[10.5rem]"
        />
        <Button type="submit" disabled={saving || !title.trim()}>
          {saving ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Plus className="mr-1.5 size-3.5" />}
          Ajouter
        </Button>
      </div>
      {error && <p className="text-destructive text-xs">{error}</p>}
    </form>
  )
}

/**
 * Tâches d'un contact. `compact` : carte de l'onglet Informations (3 tâches
 * ouvertes, sans les tâches faites), sinon l'onglet Tâches complet.
 */
export function ContactTasks({
  contactId,
  tasks,
  compact = false,
  onShowAll,
}: {
  contactId: string
  tasks: Task[]
  compact?: boolean
  onShowAll?: () => void
}) {
  const { pending, toggle, error } = useTaskToggle()
  const [showDone, setShowDone] = useState(false)
  const open = tasks.filter((t) => !t.done)
  const done = tasks.filter((t) => t.done)
  const summary = summarizeTasks(tasks)
  const visible = compact ? open.slice(0, 3) : open

  return (
    <div className={cn("bg-card rounded-xl border", compact ? "p-5" : "p-6")}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className={cn("font-medium tracking-tight", compact ? "text-sm" : "text-[17px]")}>Tâches</h2>
        <p className="text-muted-foreground text-xs">
          {summary.overdue > 0 && <span className="text-destructive">{summary.overdue} en retard · </span>}
          {summary.today > 0 && <span className="text-amber-700 dark:text-amber-400">{summary.today} aujourd&apos;hui · </span>}
          {summary.open === 0 ? "Rien à faire" : `${summary.open} à faire`}
        </p>
      </div>
      <NewTaskForm contactId={contactId} />
      {error && <p className="text-destructive mt-2 text-xs">{error}</p>}
      {visible.length > 0 && (
        <ul className="divide-border/70 mt-2 divide-y">
          {visible.map((t) => (
            <TaskItem key={t.id} task={t} pending={!!pending[t.id]} onToggle={() => toggle(t)} />
          ))}
        </ul>
      )}
      {compact && open.length > 3 && onShowAll && (
        <button type="button" onClick={onShowAll} className="text-muted-foreground hover:text-foreground mt-1 text-xs transition-colors">
          +{open.length - 3} autre{open.length - 3 > 1 ? "s" : ""} · voir toutes les tâches →
        </button>
      )}
      {!compact && open.length === 0 && done.length === 0 && (
        <p className="text-muted-foreground mt-4 text-sm">
          Aucune tâche pour ce contact. Notez ici ce qu&apos;il reste à faire : rappeler, envoyer un devis, relancer…
        </p>
      )}
      {!compact && done.length > 0 && (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => setShowDone((v) => !v)}
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs transition-colors"
          >
            {showDone ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            {done.length} tâche{done.length > 1 ? "s" : ""} faite{done.length > 1 ? "s" : ""}
          </button>
          {showDone && (
            <ul className="divide-border/70 mt-1 divide-y">
              {done.map((t) => (
                <TaskItem key={t.id} task={t} pending={!!pending[t.id]} onToggle={() => toggle(t)} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/** Tableau de bord : tâches ouvertes de tous les contacts, retards d'abord. */
export function TasksCard({ items }: { items: Task[] }) {
  const { pending, toggle, error } = useTaskToggle()
  if (items.length === 0) return null
  const summary = summarizeTasks(items)
  const visible = items.slice(0, 8)

  return (
    <div className="bg-card overflow-hidden rounded-2xl border">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-6 pt-5 pb-3">
        <h2 className="text-[17px] font-medium tracking-tight">Tâches</h2>
        <p className="text-muted-foreground text-[13px]">
          {summary.overdue > 0 && <span className="text-destructive">{summary.overdue} en retard · </span>}
          {summary.today > 0 && <span className="text-amber-700 dark:text-amber-400">{summary.today} aujourd&apos;hui · </span>}
          {summary.open} à faire
        </p>
      </div>
      <div className="rule-dotted mx-6" />
      {error && <p className="text-destructive px-6 pt-2 text-xs">{error}</p>}
      <div className="divide-border/70 divide-y px-3 py-2">
        {visible.map((t) => (
          <div key={t.id} className="flex items-center gap-3 rounded-xl px-3 py-2.5">
            <TaskCheck done={t.done} pending={!!pending[t.id]} onToggle={() => toggle(t)} label="Marquer comme faite" />
            <Link
              href={`/dashboard/contacts/${t.contactId}?tab=taches`}
              className="min-w-0 flex-1 rounded-lg transition-colors hover:text-foreground/80"
            >
              <p className="truncate text-[14px]">{t.title}</p>
              <p className="text-muted-foreground truncate text-xs">
                {t.contactName}
                {t.dueDate && (
                  <>
                    {" · "}
                    <TaskDue task={t} />
                  </>
                )}
              </p>
            </Link>
          </div>
        ))}
      </div>
      {items.length > visible.length && (
        <p className="text-muted-foreground px-6 pb-4 text-xs">
          +{items.length - visible.length} autre{items.length - visible.length > 1 ? "s" : ""}, dans les fiches contact
        </p>
      )}
    </div>
  )
}
