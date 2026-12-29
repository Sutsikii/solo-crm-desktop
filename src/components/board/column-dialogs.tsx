import { useState } from "react"
import { deleteColumn, saveColumn } from "@/app/actions/board"
import { useAction } from "@/components/board/use-action"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { BoardColumn } from "@/lib/board"

/** Ajoute une colonne (`column` null) ou en modifie une. */
export function ColumnDialog({ column, onClose }: { column: BoardColumn | null; onClose: () => void }) {
  const [name, setName] = useState(column?.name ?? "")
  const [isDone, setIsDone] = useState(column?.isDone ?? false)
  const { busy, error, run } = useAction()

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (await run(() => saveColumn(column?.id ?? null, { name, isDone }))) onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-5">
          <DialogHeader>
            <DialogTitle>{column ? "Modifier la colonne" : "Ajouter une colonne"}</DialogTitle>
            <DialogDescription className={column ? "sr-only" : undefined}>
              {column ? "Nom et type de la colonne" : "Elle est ajoutée à droite du tableau."}
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="column-name">Nom</FieldLabel>
            <Input id="column-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" required />
          </Field>
          <label className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" checked={isDone} onChange={(e) => setIsDone(e.target.checked)} className="accent-primary mt-0.5 size-4 shrink-0" />
            <span>
              Colonne de cartes terminées
              <span className="text-muted-foreground block text-xs">Une date limite passée n&apos;y est plus signalée en retard.</span>
            </span>
          </label>
          {error && <p className="text-destructive text-sm">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Annuler
            </Button>
            <Button type="submit" disabled={busy || !name.trim()}>
              {column ? "Enregistrer" : "Ajouter"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Suppression d'une colonne : ses cartes doivent d'abord aller ailleurs. */
export function DeleteColumnDialog({
  column,
  others,
  cardCount,
  archivedCount,
  onClose,
}: {
  column: BoardColumn
  others: BoardColumn[]
  /** Toutes les cartes de la colonne, archivées comprises. */
  cardCount: number
  archivedCount: number
  onClose: () => void
}) {
  const [target, setTarget] = useState("")
  const { busy, error, run } = useAction()
  const plural = cardCount > 1 ? "s" : ""

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Supprimer la colonne « {column.name} » ?</DialogTitle>
          <DialogDescription>
            {cardCount === 0
              ? "Elle ne contient aucune carte."
              : `Elle contient ${cardCount} carte${plural}${archivedCount > 0 ? `, dont ${archivedCount} archivée${archivedCount > 1 ? "s" : ""}` : ""}. Choisissez où ${cardCount > 1 ? "les" : "la"} déplacer.`}
          </DialogDescription>
        </DialogHeader>
        {cardCount > 0 && (
          <Field>
            <FieldLabel htmlFor="column-target">Déplacer vers</FieldLabel>
            <Select value={target} onValueChange={setTarget}>
              <SelectTrigger id="column-target" className="w-full">
                <SelectValue placeholder="Choisir une colonne…" />
              </SelectTrigger>
              <SelectContent>
                {others.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        {error && <p className="text-destructive text-sm">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button
            variant="destructive"
            disabled={busy || (cardCount > 0 && !target)}
            onClick={async () => (await run(() => deleteColumn(column.id, target || null))) && onClose()}
          >
            {cardCount > 0 ? "Déplacer et supprimer" : "Supprimer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
