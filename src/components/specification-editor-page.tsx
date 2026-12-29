import { lazy, Suspense, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { downloadUrl } from "@/lib/desktop-bridge"
import type { Block } from "@blocknote/core"
import {
  deleteSpecification,
  updateSpecificationContent,
  updateSpecificationDetails,
} from "@/app/actions/specifications"
import type { RichTextChange } from "@/components/rich-text-editor"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  FileDown,
  FileText,
  Loader2,
  Receipt,
  Trash2,
  TriangleAlert,
} from "lucide-react"

// BlockNote (lourd) n'est chargé qu'à l'ouverture d'un cahier des charges.
const RichTextEditor = lazy(() => import("@/components/rich-text-editor").then((m) => ({ default: m.RichTextEditor })))

function EditorLoading() {
  return (
    <div className="space-y-3 px-[54px] pt-2">
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-5 w-1/2" />
      <Skeleton className="h-5 w-3/5" />
    </div>
  )
}

type LinkOption = { id: string; number: string; title: string | null }

export type SpecificationEditorData = {
  id: string
  title: string
  content: Block[] | null
  markdown: string
  quoteId: string | null
  invoiceId: string | null
  updatedAt: string
}

type SaveState = "idle" | "saving" | "saved" | "error"

const NONE = "none"

function formatUpdatedAt(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" }).format(new Date(iso))
}

export function SpecificationEditorPage({
  spec,
  contact,
  quotes,
  invoices,
}: {
  spec: SpecificationEditorData
  contact: { id: string; name: string }
  quotes: LinkOption[]
  invoices: LinkOption[]
}) {
  const router = useRouter()

  const [title, setTitle] = useState(spec.title)
  const [quoteId, setQuoteId] = useState(spec.quoteId ?? NONE)
  const [invoiceId, setInvoiceId] = useState(spec.invoiceId ?? NONE)
  const [updatedAt, setUpdatedAt] = useState(spec.updatedAt)
  const [saveState, setSaveState] = useState<SaveState>("idle")
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const pendingContent = useRef<RichTextChange | null>(null)
  const contentTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latestMarkdown = useRef(spec.markdown)

  const [downloadingPdf, setDownloadingPdf] = useState(false)
  const lastSave = useRef<Promise<void>>(Promise.resolve())

  function save(task: () => Promise<{ updatedAt: string }>) {
    setSaveState("saving")
    lastSave.current = task().then(
      (res) => {
        setUpdatedAt(res.updatedAt)
        setSaveState("saved")
      },
      () => setSaveState("error")
    )
    return lastSave.current
  }

  function flushContent() {
    if (contentTimer.current) clearTimeout(contentTimer.current)
    contentTimer.current = null
    const change = pendingContent.current
    if (!change) return lastSave.current
    pendingContent.current = null
    return save(() =>
      updateSpecificationContent(spec.id, {
        content: JSON.parse(JSON.stringify(change.content)),
        markdown: change.markdown,
      })
    )
  }

  function handleContentChange(change: RichTextChange) {
    pendingContent.current = change
    latestMarkdown.current = change.markdown
    setSaveState("saving")
    if (contentTimer.current) clearTimeout(contentTimer.current)
    contentTimer.current = setTimeout(flushContent, 800)
  }

  function handleTitleChange(value: string) {
    setTitle(value)
    setSaveState("saving")
    if (titleTimer.current) clearTimeout(titleTimer.current)
    titleTimer.current = setTimeout(
      () => save(() => updateSpecificationDetails(spec.id, { title: value })),
      600
    )
  }

  function handleQuoteChange(value: string) {
    setQuoteId(value)
    save(() => updateSpecificationDetails(spec.id, { quoteId: value === NONE ? null : value }))
  }

  function handleInvoiceChange(value: string) {
    setInvoiceId(value)
    save(() => updateSpecificationDetails(spec.id, { invoiceId: value === NONE ? null : value }))
  }

  // Ne rien perdre en quittant la page pendant le délai d'enregistrement.
  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (pendingContent.current) {
        flushContent()
        e.preventDefault()
      }
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload)
      flushContent()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Le PDF est généré côté serveur depuis le Markdown enregistré : on enregistre d'abord.
  async function handleDownloadPdf() {
    setDownloadingPdf(true)
    if (titleTimer.current) {
      clearTimeout(titleTimer.current)
      titleTimer.current = null
      await save(() => updateSpecificationDetails(spec.id, { title }))
    }
    await flushContent()
    await downloadUrl(`/api/specifications/${spec.id}/pdf`)
    setDownloadingPdf(false)
  }

  function handleDownloadMarkdown() {
    const md = `# ${title.trim() || "Cahier des charges"}\n\n${latestMarkdown.current}`
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `${(title.trim() || "cahier-des-charges").replace(/[\\/:*?"<>|]+/g, "-")}.md`
    a.click()
    URL.revokeObjectURL(url)
  }

  async function handleDelete() {
    setDeleting(true)
    pendingContent.current = null
    await deleteSpecification(spec.id)
    router.push(`/dashboard/contacts/${contact.id}?tab=cahiers`)
  }

  const linkedQuote = quotes.find((q) => q.id === quoteId)
  const linkedInvoice = invoices.find((i) => i.id === invoiceId)

  return (
    <div className="flex flex-col h-full">
      <div className="shrink-0 border-b bg-background px-6 pt-3 pb-4">
        <div className="flex items-center justify-between gap-4">
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2.5 gap-1.5 text-muted-foreground hover:text-foreground"
            asChild
          >
            <Link href={`/dashboard/contacts/${contact.id}?tab=cahiers`}>
              <ArrowLeft className="size-4" />
              Retour aux cahiers des charges
            </Link>
          </Button>

          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
              {saveState === "saving" && (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  Enregistrement…
                </>
              )}
              {saveState === "saved" && (
                <>
                  <CheckCircle2 className="size-3.5 text-green-500" />
                  Enregistré
                </>
              )}
              {saveState === "error" && (
                <span className="flex items-center gap-1.5 text-destructive">
                  <TriangleAlert className="size-3.5" />
                  Échec de l&apos;enregistrement
                </span>
              )}
              {saveState === "idle" && <>Modifié le {formatUpdatedAt(updatedAt)}</>}
            </span>
            <Button size="sm" variant="outline" onClick={handleDownloadPdf} disabled={downloadingPdf}>
              {downloadingPdf ? (
                <Loader2 className="size-3.5 mr-1.5 animate-spin" />
              ) : (
                <FileDown className="size-3.5 mr-1.5" />
              )}
              PDF
            </Button>
            <Button size="sm" variant="outline" onClick={handleDownloadMarkdown}>
              <Download className="size-3.5 mr-1.5" />
              Markdown
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-8 text-destructive hover:text-destructive"
              title="Supprimer"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto bg-background">
        <div className="mx-auto max-w-3xl pt-12 pb-32">
          <div className="px-[54px]">
            <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
              Cahier des charges · {contact.name}
            </p>
            <input
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder="Sans titre"
              aria-label="Titre du cahier des charges"
              className="mt-2 w-full bg-transparent text-[34px] leading-tight font-semibold tracking-tight outline-none placeholder:text-muted-foreground/40"
            />

            <dl className="mt-5 grid grid-cols-[8rem_1fr] items-center gap-x-3 gap-y-1.5 border-b pb-5 text-sm">
              <dt className="flex items-center gap-2 text-muted-foreground">
                <FileText className="size-3.5" />
                Devis lié
              </dt>
              <dd className="flex items-center gap-2">
                <Select value={quoteId} onValueChange={handleQuoteChange}>
                  <SelectTrigger size="sm" className="h-8 w-64 border-transparent shadow-none hover:bg-muted">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Aucun</SelectItem>
                    {quotes.map((q) => (
                      <SelectItem key={q.id} value={q.id}>
                        {q.number}
                        {q.title ? ` — ${q.title}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {linkedQuote && (
                  <Link
                    href={`/dashboard/contacts/${contact.id}/quotes/${linkedQuote.id}`}
                    className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    Ouvrir
                  </Link>
                )}
              </dd>

              <dt className="flex items-center gap-2 text-muted-foreground">
                <Receipt className="size-3.5" />
                Facture liée
              </dt>
              <dd className="flex items-center gap-2">
                <Select value={invoiceId} onValueChange={handleInvoiceChange}>
                  <SelectTrigger size="sm" className="h-8 w-64 border-transparent shadow-none hover:bg-muted">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Aucune</SelectItem>
                    {invoices.map((inv) => (
                      <SelectItem key={inv.id} value={inv.id}>
                        {inv.number}
                        {inv.title ? ` — ${inv.title}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {linkedInvoice && (
                  <Link
                    href={`/dashboard/contacts/${contact.id}/invoices/${linkedInvoice.id}`}
                    className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    Ouvrir
                  </Link>
                )}
              </dd>
            </dl>
          </div>

          <div className="pt-6">
            <Suspense fallback={<EditorLoading />}>
              <RichTextEditor
                initialContent={spec.content}
                initialMarkdown={spec.markdown}
                onChange={handleContentChange}
              />
            </Suspense>
          </div>
        </div>
      </div>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Supprimer le cahier des charges</DialogTitle>
            <DialogDescription>
              Êtes-vous sûr de vouloir supprimer{" "}
              <span className="font-medium text-foreground">{title.trim() || "ce cahier des charges"}</span> ?
              Cette action est irréversible.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)} disabled={deleting}>
              Annuler
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting && <Loader2 className="size-4 mr-2 animate-spin" />}
              {deleting ? "Suppression..." : "Supprimer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
