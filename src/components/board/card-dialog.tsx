import { useState } from "react"
import { Archive, ArchiveRestore, Loader2, Plus, Trash2, X } from "lucide-react"
import { deleteCard, setCardArchived, updateCard, type CardInput } from "@/app/actions/board"
import { ProjectDot } from "@/components/board/card-meta"
import { ConfirmDeleteDialog } from "@/components/board/confirm-delete-dialog"
import { useAction } from "@/components/board/use-action"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { NO_PROJECT, PRIORITIES, type BoardCard, type BoardProject, type Priority } from "@/lib/board"
import { dueInputValue } from "@/lib/tasks"
import { cn } from "@/lib/utils"

type Item = { key: number; text: string; done: boolean }

/** Fiche d'une carte : tout s'enregistre d'un coup, avec un rappel si on ferme avant. */
export function CardDialog({
  card,
  columnName,
  projects,
  onClose,
}: {
  card: BoardCard
  columnName: string
  projects: BoardProject[]
  onClose: () => void
}) {
  const [title, setTitle] = useState(card.title)
  const [description, setDescription] = useState(card.description ?? "")
  const [projectId, setProjectId] = useState(card.projectId ?? NO_PROJECT)
  const [priority, setPriority] = useState<Priority>(card.priority)
  const [dueDate, setDueDate] = useState(dueInputValue(card.dueDate))
  const [items, setItems] = useState<Item[]>(card.checklist.map((item, key) => ({ key, ...item })))
  const [newItem, setNewItem] = useState("")
  const [leaving, setLeaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const { busy, error, run } = useAction()

  // Une ligne tapée sans Entrée compte aussi.
  const checklist = [...items, { text: newItem, done: false }]
    .map(({ text, done }) => ({ text: text.trim(), done }))
    .filter((i) => i.text)
  const input: CardInput = {
    title: title.trim(),
    description,
    projectId: projectId === NO_PROJECT ? null : projectId,
    priority,
    dueDate,
    checklist,
  }
  const initial: CardInput = {
    title: card.title,
    description: card.description ?? "",
    projectId: card.projectId,
    priority: card.priority,
    dueDate: dueInputValue(card.dueDate),
    checklist: card.checklist.map(({ text, done }) => ({ text, done })),
  }
  const dirty = JSON.stringify(input) !== JSON.stringify(initial)

  const save = () => updateCard(card.id, input)
  const patchItem = (key: number, patch: Partial<Item>) =>
    setItems((list) => list.map((i) => (i.key === key ? { ...i, ...patch } : i)))

  function addItem() {
    if (!newItem.trim()) return
    setItems((list) => [...list, { key: Math.max(-1, ...list.map((i) => i.key)) + 1, text: newItem.trim(), done: false }])
    setNewItem("")
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (await run(save)) onClose()
  }

  // Archiver garde aussi les modifications en cours.
  async function toggleArchive() {
    const ok = await run(async () => {
      if (dirty) await save()
      await setCardArchived(card.id, !card.archivedAt)
    })
    if (ok) onClose()
  }

  if (deleting) {
    return (
      <ConfirmDeleteDialog
        title="Supprimer cette carte ?"
        onConfirm={async () => {
          await deleteCard(card.id)
          onClose()
        }}
        onClose={() => setDeleting(false)}
      >
        « {card.title} » sera supprimée définitivement. Pour la garder de côté, archivez-la.
      </ConfirmDeleteDialog>
    )
  }

  const doneCount = items.filter((i) => i.done).length
  // Projets en cours, plus celui de la carte s'il est archivé.
  const choices = projects.filter((p) => !p.archived || p.id === card.projectId)

  return (
    <Dialog open onOpenChange={(open) => !open && (dirty ? setLeaving(true) : onClose())}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{card.archivedAt ? "Carte archivée" : "Carte"}</DialogTitle>
            <DialogDescription>Dans la colonne « {columnName} »</DialogDescription>
          </DialogHeader>
          <FieldGroup className="my-5 gap-5">
            <Field>
              <FieldLabel htmlFor="card-title">Titre</FieldLabel>
              <Input id="card-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoComplete="off" required />
            </Field>
            <Field>
              <FieldLabel htmlFor="card-description">Description</FieldLabel>
              <Textarea id="card-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={4} />
            </Field>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="card-project">Projet</FieldLabel>
                <Select value={projectId} onValueChange={setProjectId}>
                  <SelectTrigger id="card-project" className="w-full min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_PROJECT}>Sans projet</SelectItem>
                    {choices.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        <ProjectDot color={p.color} />
                        {p.archived ? `${p.name} (archivé)` : p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="card-priority">Priorité</FieldLabel>
                <Select value={priority} onValueChange={(v) => setPriority(v as Priority)}>
                  <SelectTrigger id="card-priority" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PRIORITIES.map((p) => (
                      <SelectItem key={p.value} value={p.value}>
                        {p.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="card-due">Date limite</FieldLabel>
                <Input id="card-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
            </div>
            <fieldset className="space-y-2">
              <legend className="mb-2 flex w-full items-baseline justify-between text-sm font-medium">
                Liste à cocher
                {items.length > 0 && (
                  <span className="text-muted-foreground text-xs font-normal tabular-nums">
                    {doneCount}/{items.length}
                  </span>
                )}
              </legend>
              {items.map((item) => (
                <div key={item.key} className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={item.done}
                    onChange={(e) => patchItem(item.key, { done: e.target.checked })}
                    aria-label={`Fait : ${item.text}`}
                    className="accent-primary size-4 shrink-0"
                  />
                  <Input
                    value={item.text}
                    onChange={(e) => patchItem(item.key, { text: e.target.value })}
                    // Entrée ne ferme pas la fiche depuis une ligne de la liste.
                    onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                    maxLength={300}
                    autoComplete="off"
                    aria-label="Texte de la ligne"
                    className={cn("h-8", item.done && "text-muted-foreground line-through")}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Retirer « ${item.text} »`}
                    onClick={() => setItems((list) => list.filter((i) => i.key !== item.key))}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
              ))}
              <div className="flex items-center gap-2.5">
                <Plus className="text-muted-foreground size-4 shrink-0" aria-hidden />
                <Input
                  value={newItem}
                  onChange={(e) => setNewItem(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return
                    e.preventDefault()
                    addItem()
                  }}
                  placeholder="Ajouter une ligne, puis Entrée"
                  aria-label="Nouvelle ligne de la liste à cocher"
                  maxLength={300}
                  autoComplete="off"
                  className="h-8"
                />
              </div>
            </fieldset>
          </FieldGroup>
          {error && <p className="text-destructive mb-3 text-sm">{error}</p>}
          {leaving && dirty ? (
            <DialogFooter className="items-center sm:justify-between">
              <p role="alert" className="text-sm">
                Modifications non enregistrées
              </p>
              <div className="flex gap-2.5">
                <Button type="button" variant="outline" className="rounded-full" onClick={onClose} disabled={busy}>
                  Abandonner
                </Button>
                <Button type="submit" className="rounded-full" disabled={busy || !title.trim()}>
                  Enregistrer
                </Button>
              </div>
            </DialogFooter>
          ) : (
            <DialogFooter className="sm:justify-between">
              <div className="flex gap-1">
                <Button type="button" variant="ghost" className="rounded-full" onClick={toggleArchive} disabled={busy || !title.trim()}>
                  {card.archivedAt ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
                  {card.archivedAt ? "Restaurer" : "Archiver"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive hover:text-destructive rounded-full"
                  onClick={() => setDeleting(true)}
                  disabled={busy}
                >
                  <Trash2 className="size-3.5" />
                  Supprimer
                </Button>
              </div>
              <Button type="submit" disabled={busy || !title.trim()}>
                {busy && <Loader2 className="size-3.5 animate-spin" />}
                Enregistrer
              </Button>
            </DialogFooter>
          )}
        </form>
      </DialogContent>
    </Dialog>
  )
}
