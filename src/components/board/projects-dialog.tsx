import { useState } from "react"
import { Archive, ArchiveRestore, Check, Pencil, Plus, Trash2 } from "lucide-react"
import { deleteProject, saveProject, setProjectArchived } from "@/app/actions/board"
import { ProjectDot } from "@/components/board/card-meta"
import { ConfirmDeleteDialog } from "@/components/board/confirm-delete-dialog"
import { useAction } from "@/components/board/use-action"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PROJECT_COLORS, type Board, type BoardProject, type ProjectColor, type ProjectKind } from "@/lib/board"
import { cn } from "@/lib/utils"

export type ContactOption = { id: string; name: string }

const COLOR_NAMES = Object.keys(PROJECT_COLORS) as ProjectColor[]

function ProjectForm({
  project,
  suggestedColor,
  contacts,
  onDone,
}: {
  project: BoardProject | null
  suggestedColor: ProjectColor
  contacts: ContactOption[]
  onDone: () => void
}) {
  const [name, setName] = useState(project?.name ?? "")
  const [color, setColor] = useState<ProjectColor>(project?.color ?? suggestedColor)
  const [kind, setKind] = useState<ProjectKind>(project?.kind ?? "PERSONAL")
  const [contactId, setContactId] = useState(project?.contactId ?? "")
  const { busy, error, run } = useAction()

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const data = { name, color, kind, contactId: kind === "CLIENT" ? contactId : null }
    if (await run(() => saveProject(project?.id ?? null, data))) onDone()
  }

  return (
    <form onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>{project ? "Modifier le projet" : "Nouveau projet"}</DialogTitle>
        <DialogDescription>Un projet client est relié à une fiche contact.</DialogDescription>
      </DialogHeader>
      <FieldGroup className="my-5 gap-5">
        <Field>
          <FieldLabel htmlFor="project-name">Nom</FieldLabel>
          <Input id="project-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" required />
        </Field>
        <fieldset>
          <legend className="mb-2.5 text-sm font-medium">Couleur</legend>
          <div className="flex flex-wrap gap-2">
            {COLOR_NAMES.map((c) => (
              <label key={c} title={PROJECT_COLORS[c].label} className="cursor-pointer">
                <input
                  type="radio"
                  name="project-color"
                  className="peer sr-only"
                  checked={color === c}
                  onChange={() => setColor(c)}
                  aria-label={PROJECT_COLORS[c].label}
                />
                <span
                  className={cn(
                    "text-background ring-offset-background flex size-7 items-center justify-center rounded-full ring-offset-2 peer-checked:ring-2 peer-focus-visible:ring-2",
                    "ring-foreground/50",
                    PROJECT_COLORS[c].dot,
                  )}
                >
                  {color === c && <Check className="size-4" strokeWidth={3} aria-hidden />}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-2.5 text-sm font-medium">Type</legend>
          <div className="flex gap-5 text-sm">
            {(["PERSONAL", "CLIENT"] as const).map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input type="radio" name="project-kind" className="accent-primary size-4" checked={kind === k} onChange={() => setKind(k)} />
                {k === "PERSONAL" ? "Perso" : "Client"}
              </label>
            ))}
          </div>
        </fieldset>
        {kind === "CLIENT" && (
          <Field>
            <FieldLabel htmlFor="project-contact">Client</FieldLabel>
            {contacts.length === 0 ? (
              <p className="text-muted-foreground text-sm">Aucun contact pour l&apos;instant : créez d&apos;abord la fiche du client.</p>
            ) : (
              <Select value={contactId} onValueChange={setContactId}>
                <SelectTrigger id="project-contact" className="w-full">
                  <SelectValue placeholder="Choisir un client…" />
                </SelectTrigger>
                <SelectContent>
                  {contacts.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        )}
      </FieldGroup>
      {error && <p className="text-destructive mb-3 text-sm">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={busy}>
          Annuler
        </Button>
        <Button type="submit" disabled={busy || !name.trim() || (kind === "CLIENT" && !contactId)}>
          {project ? "Enregistrer" : "Créer le projet"}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** Gestion des projets : créer, modifier, archiver, restaurer, supprimer. */
export function ProjectsDialog({ board, contacts, onClose }: { board: Board; contacts: ContactOption[]; onClose: () => void }) {
  const [editing, setEditing] = useState<BoardProject | "new" | null>(null)
  const [deleting, setDeleting] = useState<BoardProject | null>(null)
  const { busy, error, run } = useAction()

  const active = board.projects.filter((p) => !p.archived)
  const archived = board.projects.filter((p) => p.archived)
  const cardCount = (p: BoardProject) => board.cards.filter((c) => c.projectId === p.id && !c.archivedAt).length
  // Première couleur pas encore prise.
  const suggestedColor = COLOR_NAMES.find((c) => !active.some((p) => p.color === c)) ?? COLOR_NAMES[0]

  if (deleting) {
    return (
      <ConfirmDeleteDialog
        title={`Supprimer le projet « ${deleting.name} » ?`}
        onConfirm={() => deleteProject(deleting.id)}
        onClose={() => setDeleting(null)}
      >
        Ses cartes sont conservées et passent en « Sans projet ».
      </ConfirmDeleteDialog>
    )
  }

  const row = (p: BoardProject) => {
    const n = cardCount(p)
    const kind = p.kind === "PERSONAL" ? "Perso" : `Client · ${p.contactName ?? "fiche supprimée"}`
    return (
      <li key={p.id} className="flex items-center gap-3 py-2">
        <ProjectDot color={p.color} className="size-2.5" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">{p.name}</p>
          <p className="text-muted-foreground truncate text-xs">
            {kind} · {n} carte{n > 1 ? "s" : ""}
          </p>
        </div>
        <div className="flex">
          {!p.archived && (
            <Button variant="ghost" size="icon-sm" title="Modifier" aria-label={`Modifier ${p.name}`} onClick={() => setEditing(p)}>
              <Pencil className="size-3.5" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            title={p.archived ? "Restaurer" : "Archiver"}
            aria-label={`${p.archived ? "Restaurer" : "Archiver"} ${p.name}`}
            disabled={busy}
            onClick={() => run(() => setProjectArchived(p.id, !p.archived))}
          >
            {p.archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-destructive hover:text-destructive"
            title="Supprimer"
            aria-label={`Supprimer ${p.name}`}
            onClick={() => setDeleting(p)}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </li>
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && (editing ? setEditing(null) : onClose())}>
      <DialogContent className="sm:max-w-lg">
        {editing ? (
          <ProjectForm
            project={editing === "new" ? null : editing}
            suggestedColor={suggestedColor}
            contacts={contacts}
            onDone={() => setEditing(null)}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Projets</DialogTitle>
              <DialogDescription>Archiver un projet masque ses cartes du tableau, sans rien supprimer.</DialogDescription>
            </DialogHeader>
            {active.length > 0 ? (
              <ul className="divide-border/70 divide-y">{active.map(row)}</ul>
            ) : (
              <p className="text-muted-foreground text-sm">Aucun projet en cours. Créez-en un pour trier vos cartes.</p>
            )}
            {archived.length > 0 && (
              <div>
                <h3 className="eyebrow mb-1">Archivés</h3>
                <ul className="divide-border/70 divide-y">{archived.map(row)}</ul>
              </div>
            )}
            {error && <p className="text-destructive text-sm">{error}</p>}
            <DialogFooter>
              <Button onClick={() => setEditing("new")}>
                <Plus className="size-4" />
                Nouveau projet
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
