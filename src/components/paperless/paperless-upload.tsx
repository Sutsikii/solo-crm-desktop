// Envoi de fichiers vers Paperless depuis l'onglet : classement commun aux
// fichiers choisis (ou déposés), puis suivi du traitement (OCR) de chacun.
import * as React from "react"
import { Check, FileUp, Loader2, TriangleAlert, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  getPaperlessDocument,
  getPaperlessTask,
  uploadToPaperless,
  type PaperlessDocument,
  type PaperlessFacet,
  type PaperlessFacets,
} from "@/app/actions/paperless"
import { logError } from "@/lib/log"
import { cn } from "@/lib/utils"

const NONE = "none"
/** Suivi du traitement : au-delà, on laisse Paperless finir sans nous. */
const POLL_MS = 2000
const POLL_LIMIT_MS = 5 * 60 * 1000

const stem = (name: string) => name.replace(/\.[^.]+$/, "")

function size(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`
  return `${(bytes / 1024 / 1024).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo`
}

function FacetPick({ id, label, value, options, onChange }: { id: string; label: string; value: number | null; options: PaperlessFacet[]; onChange: (v: number | null) => void }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value === null ? NONE : String(value)} onValueChange={(v) => onChange(v === NONE ? null : Number(v))}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>Laisser Paperless décider</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.id} value={String(o.id)}>
              {o.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export type UploadRequest = { file: File; title: string }
export type UploadMeta = { correspondent: number | null; documentType: number | null; tags: number[]; created: string | null }

/** Fenêtre « Envoyer dans Paperless » : titres et classement avant l'envoi. */
export function UploadDialog({
  files,
  facets,
  onCancel,
  onSend,
}: {
  files: File[] | null
  facets: PaperlessFacets | null
  onCancel: () => void
  onSend: (items: UploadRequest[], meta: UploadMeta) => void
}) {
  const [titles, setTitles] = React.useState<string[]>([])
  const [correspondent, setCorrespondent] = React.useState<number | null>(null)
  const [documentType, setDocumentType] = React.useState<number | null>(null)
  const [tags, setTags] = React.useState<number[]>([])
  const [created, setCreated] = React.useState("")

  React.useEffect(() => {
    if (files) setTitles(files.map((f) => stem(f.name)))
  }, [files])

  const count = files?.length ?? 0
  const toggleTag = (id: number) => setTags((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]))

  return (
    <Dialog open={!!files} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Envoyer dans Paperless</DialogTitle>
          <DialogDescription>
            Paperless lit le texte (OCR) et classe le document. Ce que vous choisissez ici s&apos;applique à {count > 1 ? `ces ${count} fichiers` : "ce fichier"}.
          </DialogDescription>
        </DialogHeader>

        <div className="grid max-h-[60vh] gap-4 overflow-y-auto pr-1">
          <div className="grid gap-2">
            {files?.map((f, i) => (
              <div key={`${f.name}-${i}`} className="grid gap-1">
                <Label htmlFor={`title-${i}`} className="text-muted-foreground truncate text-xs font-normal">
                  {f.name} · {size(f.size)}
                </Label>
                <Input
                  id={`title-${i}`}
                  value={titles[i] ?? ""}
                  onChange={(e) => setTitles((t) => t.map((x, j) => (j === i ? e.target.value : x)))}
                  placeholder="Titre (sinon le nom du fichier)"
                  autoComplete="off"
                />
              </div>
            ))}
          </div>

          {facets && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <FacetPick id="up-correspondent" label="Correspondant" value={correspondent} options={facets.correspondents} onChange={setCorrespondent} />
                <FacetPick id="up-type" label="Type de document" value={documentType} options={facets.documentTypes} onChange={setDocumentType} />
              </div>
              {facets.tags.length > 0 && (
                <div className="grid gap-1.5">
                  <Label>Étiquettes</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {facets.tags.map((t) => {
                      const on = tags.includes(t.id)
                      return (
                        <button
                          key={t.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggleTag(t.id)}
                          className={cn(
                            "flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors",
                            on ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          <span className="size-2 rounded-full" style={{ background: t.color ?? "currentColor" }} />
                          {t.name}
                          {on && <Check className="size-3" />}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          <div className="grid gap-1.5 sm:w-1/2">
            <Label htmlFor="up-created">Date du document</Label>
            <Input id="up-created" type="date" value={created} onChange={(e) => setCreated(e.target.value)} />
            <span className="text-muted-foreground text-xs">Vide : Paperless la lit dans le document.</span>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Annuler
          </Button>
          <Button
            className="gap-1.5"
            disabled={count === 0}
            onClick={() => files && onSend(files.map((file, i) => ({ file, title: titles[i] ?? "" })), { correspondent, documentType, tags, created: created || null })}
          >
            <Upload className="size-3.5" />
            Envoyer {count > 1 ? `${count} fichiers` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type Item = {
  key: string
  name: string
  status: "sending" | "processing" | "done" | "failed" | "slow"
  error?: string
  documentId?: number
  taskId?: string
  since: number
}

/**
 * Envois en cours : `send` lance l'envoi, le suivi interroge Paperless jusqu'à
 * la fin du traitement. `onAdded` est appelé quand un document est prêt.
 */
export function usePaperlessUploads(onAdded: () => void) {
  const [items, setItems] = React.useState<Item[]>([])
  const patch = React.useCallback((key: string, p: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...p } : i))), [])
  const added = React.useRef(onAdded)
  React.useEffect(() => {
    added.current = onAdded
  })

  const send = React.useCallback(
    (requests: UploadRequest[], meta: UploadMeta) => {
      const fresh = requests.map((r, i) => ({ key: `${Date.now()}-${i}-${r.file.name}`, name: r.title.trim() || r.file.name, status: "sending" as const, since: Date.now() }))
      setItems((list) => [...list.filter((i) => i.status !== "done" && i.status !== "failed"), ...fresh])
      // Un fichier après l'autre : Paperless traite de toute façon dans l'ordre.
      void (async () => {
        for (const [i, r] of requests.entries()) {
          const key = fresh[i].key
          try {
            const taskId = await uploadToPaperless(r.file, { ...meta, title: r.title })
            patch(key, { status: "processing", taskId, since: Date.now() })
          } catch (e) {
            logError("paperless", e)
            patch(key, { status: "failed", error: (e as Error).message })
          }
        }
      })()
    },
    [patch]
  )

  const processing = items.filter((i) => i.status === "processing")
  const watching = processing.map((i) => i.key).join("|")
  React.useEffect(() => {
    if (!watching) return
    const timer = setInterval(() => {
      for (const item of processing) {
        if (!item.taskId) continue
        if (Date.now() - item.since > POLL_LIMIT_MS) {
          patch(item.key, { status: "slow" })
          continue
        }
        getPaperlessTask(item.taskId).then(
          (s) => {
            if (s.status === "done") {
              patch(item.key, { status: "done", documentId: s.documentId })
              added.current()
            } else if (s.status === "failed") {
              patch(item.key, { status: "failed", error: s.error })
            }
          },
          () => {}
        )
      }
    }, POLL_MS)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching, patch])

  const dismiss = React.useCallback(() => setItems((list) => list.filter((i) => i.status === "sending" || i.status === "processing")), [])
  return { items, send, dismiss }
}

const statusText: Record<Item["status"], string> = {
  sending: "Envoi…",
  processing: "Traitement par Paperless (OCR)…",
  done: "Ajouté",
  failed: "Échec",
  slow: "Toujours en traitement : il apparaîtra plus tard",
}

/** Liste des envois en cours, en bas de l'onglet. */
export function UploadTracker({ items, onDismiss, onOpen }: { items: Item[]; onDismiss: () => void; onOpen: (doc: PaperlessDocument) => void }) {
  if (items.length === 0) return null
  const busy = items.some((i) => i.status === "sending" || i.status === "processing")
  return (
    <div className="bg-card fixed right-6 bottom-6 z-40 w-[360px] overflow-hidden rounded-xl border shadow-lg">
      <div className="flex items-center gap-2 border-b px-3.5 py-2.5">
        <FileUp className="text-muted-foreground size-4" />
        <div className="flex-1 text-sm font-medium">{busy ? "Envoi vers Paperless" : "Envoi terminé"}</div>
        {!busy && (
          <button type="button" aria-label="Fermer" onClick={onDismiss} className="text-muted-foreground hover:text-foreground rounded p-0.5">
            <X className="size-4" />
          </button>
        )}
      </div>
      <ul className="max-h-64 divide-y overflow-y-auto">
        {items.map((i) => (
          <li key={i.key} className="flex items-start gap-2.5 px-3.5 py-2.5">
            <span className="mt-0.5">
              {i.status === "done" ? (
                <Check className="size-4 text-emerald-600 dark:text-emerald-400" />
              ) : i.status === "failed" ? (
                <TriangleAlert className="size-4 text-red-600 dark:text-red-400" />
              ) : i.status === "slow" ? (
                <TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" />
              ) : (
                <Loader2 className="text-muted-foreground size-4 animate-spin" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              {i.status === "done" && i.documentId ? (
                <button
                  type="button"
                  className="hover:text-primary block max-w-full truncate text-left text-sm underline-offset-2 hover:underline"
                  onClick={() => i.documentId && getPaperlessDocument(i.documentId).then(onOpen, (e) => logError("paperless", e))}
                >
                  {i.name}
                </button>
              ) : (
                <div className="truncate text-sm">{i.name}</div>
              )}
              <div className={cn("text-xs", i.status === "failed" ? "text-red-600 dark:text-red-400" : "text-muted-foreground")}>
                {i.status === "failed" && i.error ? i.error : statusText[i.status]}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
