import { useEffect, useMemo, useRef, useState, useTransition } from "react"
import { Loader2, MailCheck, PenSquare, RefreshCw, Save, Send, Trash2 } from "lucide-react"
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
import {
  MailViewer,
  receivedToItem,
  sentToItem,
  type SerializedEmailLog,
  type SerializedReceivedEmail,
} from "@/components/mail-viewer"
import {
  sendCustomEmail,
  saveEmailDraft,
  deleteEmailDraft,
  previewCustomEmail,
  sendTestCustomEmail,
  getReceivedEmailHtml,
  syncContactInbox,
} from "@/app/actions/mail"

export function ContactEmails({
  contactId,
  contactEmail,
  emails,
  receivedEmails,
}: {
  contactId: string
  contactEmail: string | null
  emails: SerializedEmailLog[]
  receivedEmails: SerializedReceivedEmail[]
}) {
  const items = useMemo(
    () => [...receivedEmails.map(receivedToItem), ...emails.map(sentToItem)],
    [receivedEmails, emails]
  )
  const [syncing, startSync] = useTransition()
  const [syncNotice, setSyncNotice] = useState<string | null>(null)

  function sync() {
    setSyncNotice(null)
    startSync(async () => {
      try {
        const imported = await syncContactInbox(contactId)
        setSyncNotice(imported > 0 ? `${imported} nouvel(s) e-mail(s) importé(s)` : "Aucun nouvel e-mail")
      } catch (e) {
        setSyncNotice(e instanceof Error ? e.message : "Échec de la synchronisation")
      }
    })
  }

  const [open, setOpen] = useState(false)
  const [subject, setSubject] = useState("")
  const [body, setBody] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [draftId, setDraftId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [action, setAction] = useState<"send" | "save" | "delete" | "test" | null>(null)
  const [pending, startTransition] = useTransition()

  const [previewHtml, setPreviewHtml] = useState("")
  const [sender, setSender] = useState<{ name: string; email: string } | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const requestRef = useRef(0)

  // Rend côté serveur le mail exactement tel qu'il sera envoyé, après une pause de saisie.
  useEffect(() => {
    if (!open) return
    const requestId = ++requestRef.current
    setRefreshing(true)
    const timer = setTimeout(async () => {
      try {
        const next = await previewCustomEmail({ subject, body })
        if (requestId === requestRef.current) {
          setPreviewHtml(next.html)
          setSender(next.from)
        }
      } catch {
        // on garde le dernier aperçu valide
      } finally {
        if (requestId === requestRef.current) setRefreshing(false)
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [open, subject, body])

  function openComposer(draft?: SerializedEmailLog, initialSubject = "") {
    setDraftId(draft?.id ?? null)
    setSubject(draft?.subject ?? initialSubject)
    setBody(draft?.body ?? "")
    setError(null)
    setNotice(null)
    setOpen(true)
  }

  function run(kind: "send" | "save" | "delete", fn: () => Promise<void>) {
    setError(null)
    setAction(kind)
    startTransition(async () => {
      try {
        await fn()
        setOpen(false)
      } catch (e) {
        setError(e instanceof Error ? e.message : "Une erreur est survenue")
      } finally {
        setAction(null)
      }
    })
  }

  // Le test ne ferme pas la fenêtre : on veut pouvoir ajuster le texte après l'avoir reçu.
  function sendTest() {
    setError(null)
    setNotice(null)
    setAction("test")
    startTransition(async () => {
      try {
        const to = await sendTestCustomEmail({ subject, body })
        setNotice(`Test envoyé à ${to}`)
      } catch (e) {
        setError(e instanceof Error ? e.message : "Échec de l'envoi du test")
      } finally {
        setAction(null)
      }
    })
  }

  const send = () => run("send", () => sendCustomEmail(contactId, { subject, body }, draftId ?? undefined))
  const saveDraft = () => run("save", () => saveEmailDraft(contactId, { subject, body }, draftId ?? undefined))
  const discardDraft = () => run("delete", () => deleteEmailDraft(contactId, draftId!))

  function reply(mail: SerializedReceivedEmail) {
    const base = mail.subject.trim()
    openComposer(undefined, /^re\s*:/i.test(base) ? base : `Re: ${base}`)
  }

  return (
    <div className="space-y-2">
      <MailViewer
        items={items}
        loadHtml={getReceivedEmailHtml}
        onEditDraft={(draft) => openComposer(draft)}
        onReply={contactEmail ? reply : undefined}
        emptyLabel="Aucun e-mail échangé avec ce contact. La boîte Gmail est analysée automatiquement toutes les 10 minutes."
        toolbar={
          <>
            <Button
              size="icon"
              variant="ghost"
              disabled={syncing || !contactEmail}
              title="Synchroniser : cherche dans la boîte Gmail les mails de ce contact (et de son domaine) sur les 12 derniers mois"
              aria-label="Synchroniser"
              onClick={sync}
            >
              {syncing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            </Button>
            <Button
              size="icon"
              disabled={!contactEmail}
              title={contactEmail ? "Nouveau message" : "Ce contact n'a pas d'adresse e-mail"}
              aria-label="Nouveau message"
              onClick={() => openComposer()}
            >
              <PenSquare className="size-4" />
            </Button>
          </>
        }
      />
      {syncNotice && <p className="text-muted-foreground px-1 text-xs">{syncNotice}</p>}

      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>{draftId ? "Brouillon" : "Nouveau message"}</DialogTitle>
            <DialogDescription className="sr-only">Rédaction d&apos;un e-mail</DialogDescription>
          </DialogHeader>

          <dl className="rounded-md border bg-muted/40 px-3 py-2 text-sm space-y-1">
            <div className="flex gap-2">
              <dt className="w-10 shrink-0 text-muted-foreground">De</dt>
              <dd className="font-medium break-all">
                {sender ? (
                  <>
                    {sender.name} <span className="font-normal text-muted-foreground">&lt;{sender.email}&gt;</span>
                  </>
                ) : (
                  "…"
                )}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-10 shrink-0 text-muted-foreground">À</dt>
              <dd className="font-medium break-all">{contactEmail}</dd>
            </div>
          </dl>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label htmlFor="custom-subject" className="text-sm font-medium">
                  Objet
                </label>
                <Input
                  id="custom-subject"
                  value={subject}
                  maxLength={200}
                  onChange={(e) => setSubject(e.target.value)}
                  disabled={pending}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="custom-body" className="text-sm font-medium">
                  Message
                </label>
                <Textarea
                  id="custom-body"
                  value={body}
                  rows={14}
                  maxLength={5000}
                  onChange={(e) => setBody(e.target.value)}
                  disabled={pending}
                />
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
              {notice && <p className="text-sm text-green-600 dark:text-green-400">{notice}</p>}
            </div>

            {/* sandbox sans allow-scripts : le HTML est rendu isolé de l'app */}
            <div className="relative">
              <iframe
                title="Aperçu de l'e-mail"
                srcDoc={previewHtml}
                sandbox=""
                className="h-[460px] w-full rounded-md border bg-white"
              />
              {refreshing && (
                <Loader2 className="absolute right-3 top-3 size-4 animate-spin text-muted-foreground" />
              )}
            </div>
          </div>

          <DialogFooter>
            {draftId && (
              <Button
                variant="ghost"
                className="text-destructive sm:mr-auto"
                onClick={discardDraft}
                disabled={pending}
              >
                {action === "delete" ? (
                  <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                ) : (
                  <Trash2 className="size-3.5 mr-1.5" />
                )}
                Supprimer
              </Button>
            )}
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Annuler
            </Button>
            <Button
              variant="outline"
              onClick={sendTest}
              disabled={pending || !subject.trim() || !body.trim()}
            >
              {action === "test" ? (
                <Loader2 className="size-3.5 mr-1.5 animate-spin" />
              ) : (
                <MailCheck className="size-3.5 mr-1.5" />
              )}
              M&apos;envoyer un test
            </Button>
            <Button
              variant="outline"
              onClick={saveDraft}
              disabled={pending || (!subject.trim() && !body.trim())}
            >
              {action === "save" ? (
                <Loader2 className="size-3.5 mr-1.5 animate-spin" />
              ) : (
                <Save className="size-3.5 mr-1.5" />
              )}
              Enregistrer le brouillon
            </Button>
            <Button onClick={send} disabled={pending || !subject.trim() || !body.trim()}>
              {action === "send" ? (
                <Loader2 className="size-3.5 mr-1.5 animate-spin" />
              ) : (
                <Send className="size-3.5 mr-1.5" />
              )}
              {action === "send" ? "Envoi…" : "Envoyer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
