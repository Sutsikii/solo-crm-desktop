import { useEffect, useRef, useState } from "react"
import { Loader2, Paperclip, Send } from "lucide-react"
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
import type { EmailDraft } from "@/lib/email-draft"

export type EmailPreview = {
  to: string
  subject: string
  body: string
  html: string
  attachmentName: string
}

export function EmailPreviewDialog({
  preview,
  sending,
  error,
  onRefresh,
  onConfirm,
  onClose,
}: {
  preview: EmailPreview | null
  sending: boolean
  error: string | null
  onRefresh: (draft: Required<EmailDraft>) => Promise<EmailPreview>
  onConfirm: (draft: Required<EmailDraft>) => void
  onClose: () => void
}) {
  return (
    <Dialog open={!!preview} onOpenChange={(open) => !open && !sending && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Aperçu de l&apos;e-mail</DialogTitle>
          <DialogDescription>
            Modifiez l&apos;objet et le texte si besoin, l&apos;aperçu se met à jour en direct.
          </DialogDescription>
        </DialogHeader>

        {preview && (
          <PreviewBody
            initial={preview}
            sending={sending}
            error={error}
            onRefresh={onRefresh}
            onConfirm={onConfirm}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function PreviewBody({
  initial,
  sending,
  error,
  onRefresh,
  onConfirm,
  onClose,
}: {
  initial: EmailPreview
  sending: boolean
  error: string | null
  onRefresh: (draft: Required<EmailDraft>) => Promise<EmailPreview>
  onConfirm: (draft: Required<EmailDraft>) => void
  onClose: () => void
}) {
  const [subject, setSubject] = useState(initial.subject)
  const [body, setBody] = useState(initial.body)
  const [html, setHtml] = useState(initial.html)
  const [refreshing, setRefreshing] = useState(false)
  const requestRef = useRef(0)
  const firstRun = useRef(true)

  // Re-rend l'aperçu côté serveur (même template que l'envoi) après une pause de saisie.
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false
      return
    }
    setRefreshing(true)
    const requestId = ++requestRef.current
    const timer = setTimeout(async () => {
      try {
        const next = await onRefresh({ subject, body })
        if (requestId === requestRef.current) setHtml(next.html)
      } catch {
        // on garde le dernier aperçu valide
      } finally {
        if (requestId === requestRef.current) setRefreshing(false)
      }
    }, 400)
    return () => clearTimeout(timer)
    // onRefresh est recréé à chaque rendu du parent : seule la saisie doit relancer le rendu
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject, body])

  return (
    <>
      <div className="space-y-3">
        <dl className="rounded-md border bg-muted/40 px-3 py-2 text-sm space-y-1">
          <div className="flex gap-2">
            <dt className="w-24 shrink-0 text-muted-foreground">À</dt>
            <dd className="font-medium break-all">{initial.to}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="w-24 shrink-0 text-muted-foreground">Pièce jointe</dt>
            <dd className="inline-flex items-center gap-1.5">
              <Paperclip className="size-3.5 text-muted-foreground" />
              {initial.attachmentName}
            </dd>
          </div>
        </dl>

        <div className="space-y-1.5">
          <label htmlFor="email-subject" className="text-sm font-medium">
            Objet
          </label>
          <Input
            id="email-subject"
            value={subject}
            maxLength={200}
            onChange={(e) => setSubject(e.target.value)}
            disabled={sending}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="email-body" className="text-sm font-medium">
            Message
          </label>
          <Textarea
            id="email-body"
            value={body}
            rows={8}
            maxLength={5000}
            onChange={(e) => setBody(e.target.value)}
            disabled={sending}
          />
          <p className="text-xs text-muted-foreground">
            Une ligne vide sépare les paragraphes. Le titre, la signature et la pièce jointe sont ajoutés automatiquement.
          </p>
        </div>

        <div className="relative">
          {/* sandbox sans allow-scripts : le HTML est rendu isolé de l'app */}
          <iframe
            title="Aperçu de l'e-mail"
            srcDoc={html}
            sandbox=""
            className="h-[360px] w-full rounded-md border bg-white"
          />
          {refreshing && (
            <Loader2 className="absolute right-3 top-3 size-4 animate-spin text-muted-foreground" />
          )}
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={sending}>
          Annuler
        </Button>
        <Button onClick={() => onConfirm({ subject, body })} disabled={sending || refreshing}>
          {sending ? (
            <Loader2 className="size-3.5 mr-1.5 animate-spin" />
          ) : (
            <Send className="size-3.5 mr-1.5" />
          )}
          {sending ? "Envoi…" : "Confirmer et envoyer"}
        </Button>
      </DialogFooter>
    </>
  )
}
