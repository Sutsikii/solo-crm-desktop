// Documents Paperless : vignette, carte de résultat et visionneuse du PDF.
// Partagés par l'onglet Paperless et le widget de l'assistant.
import * as React from "react"
import { Download, ExternalLink, FileText, Loader2, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { deletePaperlessDocument, paperlessFile, paperlessMime, paperlessThumbnail, type PaperlessDocument } from "@/app/actions/paperless"
import { saveFile } from "@/lib/desktop-bridge"
import { logError } from "@/lib/log"
import { cn } from "@/lib/utils"

export function frDay(iso: string | null) {
  if (!iso) return null
  const d = new Date(`${iso}T12:00:00`)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" })
}

/** Ligne « Correspondant · Type · date ». */
export function documentMeta(doc: PaperlessDocument) {
  return [doc.correspondent, doc.documentType, frDay(doc.created)].filter(Boolean).join(" · ")
}

export function Thumbnail({ id, className }: { id: number; className?: string }) {
  const [url, setUrl] = React.useState<string | null>(null)
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => {
    let alive = true
    paperlessThumbnail(id).then(
      (u) => alive && setUrl(u),
      () => alive && setFailed(true)
    )
    return () => {
      alive = false
    }
  }, [id])
  return (
    <div className={cn("bg-muted/60 relative overflow-hidden", className)}>
      {url ? (
        <img src={url} alt="" className="size-full object-cover object-top" draggable={false} />
      ) : (
        <div className="text-muted-foreground/60 flex size-full items-center justify-center">
          {failed ? <FileText className="size-6" strokeWidth={1.4} /> : <Loader2 className="size-4 animate-spin" />}
        </div>
      )}
    </div>
  )
}

export function Excerpt({ doc, className }: { doc: PaperlessDocument; className?: string }) {
  if (doc.excerpt.length === 0) return null
  return (
    <p className={cn("text-muted-foreground text-xs leading-relaxed", className)}>
      {doc.excerpt.map((s, i) =>
        s.match ? (
          <mark key={i} className="rounded-[3px] bg-amber-200/70 px-0.5 text-foreground dark:bg-amber-400/25">
            {s.text}
          </mark>
        ) : (
          <React.Fragment key={i}>{s.text}</React.Fragment>
        )
      )}
    </p>
  )
}

export function Tags({ doc }: { doc: PaperlessDocument }) {
  if (doc.tags.length === 0) return null
  return (
    <div className="flex flex-wrap gap-1">
      {doc.tags.map((t) => (
        <Badge key={t.name} variant="outline" className="h-5 gap-1 px-1.5 text-[10px] font-normal">
          <span className="size-1.5 rounded-full" style={{ background: t.color ?? "currentColor" }} />
          {t.name}
        </Badge>
      ))}
    </div>
  )
}

/** Carte d'un résultat : vignette à gauche, titre, classement, extrait. */
export function DocumentCard({ doc, onOpen }: { doc: PaperlessDocument; onOpen: (doc: PaperlessDocument) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(doc)}
      className="group bg-card hover:border-primary/40 focus-visible:ring-ring/50 flex w-full gap-3 overflow-hidden rounded-xl border p-2.5 text-left shadow-xs transition-colors outline-none focus-visible:ring-[3px]"
    >
      <Thumbnail id={doc.id} className="h-[104px] w-[78px] shrink-0 rounded-md border" />
      <div className="flex min-w-0 flex-1 flex-col gap-1 py-0.5">
        <div className="group-hover:text-primary line-clamp-2 text-sm font-medium leading-snug">{doc.title}</div>
        <div className="text-muted-foreground truncate text-xs">{documentMeta(doc)}</div>
        <Excerpt doc={doc} className="line-clamp-2" />
        <div className="mt-auto">
          <Tags doc={doc} />
        </div>
      </div>
    </button>
  )
}

/**
 * Visionneuse : PDF (version archivée de Paperless) dans la fenêtre.
 * `onDeleted` : affiche « Supprimer » (avec confirmation).
 */
export function DocumentViewer({ doc, onClose, onDeleted }: { doc: PaperlessDocument | null; onClose: () => void; onDeleted?: (doc: PaperlessDocument) => void }) {
  const [file, setFile] = React.useState<{ id: number; url: string; mime: string } | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [confirming, setConfirming] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  const [deleteError, setDeleteError] = React.useState<string | null>(null)
  const id = doc?.id

  React.useEffect(() => {
    setConfirming(false)
    setDeleteError(null)
  }, [id])

  async function remove() {
    if (!doc) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await deletePaperlessDocument(doc.id)
      setConfirming(false)
      onDeleted?.(doc)
      onClose()
    } catch (e) {
      setDeleteError((e as Error).message)
    } finally {
      setDeleting(false)
    }
  }

  React.useEffect(() => {
    if (id === undefined || !doc) return
    let alive = true
    let url: string | null = null
    setFile(null)
    setError(null)
    paperlessFile(id).then(
      (bytes) => {
        const mime = paperlessMime(bytes, doc.mimeType)
        url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }))
        if (alive) setFile({ id, url, mime })
      },
      (e: Error) => alive && setError(e.message)
    )
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  async function download() {
    if (!doc) return
    setSaving(true)
    try {
      const bytes = await paperlessFile(doc.id, true)
      await saveFile(doc.fileName || `${doc.title}.pdf`, bytes)
    } catch (e) {
      logError("paperless", e)
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={!!doc} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[88vh] max-w-[min(1100px,94vw)] flex-col gap-3 p-4 sm:max-w-[min(1100px,94vw)]">
        {doc && (
          <>
            <DialogHeader className="flex-row items-start gap-3 space-y-0 pr-8 text-left">
              <div className="min-w-0 flex-1">
                <DialogTitle className="truncate text-base">{doc.title}</DialogTitle>
                <DialogDescription className="truncate text-xs">
                  {documentMeta(doc)}
                  {doc.pageCount ? ` · ${doc.pageCount} page${doc.pageCount > 1 ? "s" : ""}` : ""}
                </DialogDescription>
              </div>
              <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={saving} onClick={download}>
                {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
                Télécharger
              </Button>
              <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
                <a href={doc.webUrl} target="_blank" rel="noreferrer">
                  <ExternalLink className="size-3.5" />
                  Ouvrir dans Paperless
                </a>
              </Button>
              {onDeleted && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-red-600 hover:text-red-700 dark:text-red-400"
                  disabled={confirming}
                  onClick={() => setConfirming(true)}
                >
                  <Trash2 className="size-3.5" />
                  Supprimer
                </Button>
              )}
            </DialogHeader>
            {(confirming || deleteError) && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm dark:border-red-900/60 dark:bg-red-950/40">
                <div className="min-w-0 flex-1">
                  {deleteError ?? (
                    <>
                      Supprimer « {doc.title} » de Paperless ? Il part dans la corbeille de Paperless, d&apos;où vous pourrez le restaurer pendant
                      quelques jours (30 par défaut).
                    </>
                  )}
                </div>
                {deleteError ? (
                  <Button size="sm" variant="outline" className="h-7" onClick={() => { setDeleteError(null); setConfirming(false) }}>
                    Fermer
                  </Button>
                ) : (
                  <>
                    <Button size="sm" variant="outline" className="h-7" disabled={deleting} onClick={() => setConfirming(false)}>
                      Annuler
                    </Button>
                    <Button size="sm" variant="destructive" className="h-7 gap-1.5" disabled={deleting} onClick={remove}>
                      {deleting && <Loader2 className="size-3.5 animate-spin" />}
                      Supprimer
                    </Button>
                  </>
                )}
              </div>
            )}
            <div className="bg-muted/40 min-h-0 flex-1 overflow-hidden rounded-lg border">
              {error ? (
                <div className="text-muted-foreground flex size-full items-center justify-center p-6 text-center text-sm">{error}</div>
              ) : !file || file.id !== doc.id ? (
                <div className="text-muted-foreground flex size-full items-center justify-center gap-2 text-sm">
                  <Loader2 className="size-4 animate-spin" />
                  Chargement du document…
                </div>
              ) : file.mime.startsWith("image/") ? (
                <div className="flex size-full items-center justify-center p-4">
                  <img src={file.url} alt={doc.title} className="max-h-full max-w-full rounded object-contain" />
                </div>
              ) : (
                <iframe src={file.url} title={doc.title} className="size-full" />
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
