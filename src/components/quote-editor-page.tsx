import { useState, useEffect, useRef } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { pdf } from "@react-pdf/renderer"
import { QuotePDFDocument } from "./quote-pdf-document"
import type { PDFContactInfo, PDFIssuerInfo, PDFQuoteData } from "./quote-pdf-document"
import {
  updateQuote,
  sendQuoteByEmail,
  previewQuoteEmail,
  convertQuoteToInvoice,
  duplicateQuote,
  setQuoteStatus,
  type ConvertMode,
  type QuoteDefaults,
  type QuoteInvoice,
} from "@/app/actions/quotes"
import { EmailPreviewDialog, type EmailPreview } from "@/components/email-preview-dialog"
import { LinkedSpecifications } from "@/components/linked-specifications"
import type { SpecificationListItem } from "@/app/actions/specifications"
import type { EmailDraft } from "@/lib/email-draft"
import { Badge } from "@/components/ui/badge"
import { StatusSteps } from "@/components/status-steps"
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Field, FieldLabel } from "@/components/ui/field"
import { LineItemsEditor, formatCurrency, toLineInputs, toLineStates, type LineState } from "@/components/line-items"
import { VatTotalsSummary, VatTreatmentField, pricedLines, useVat } from "@/components/vat-fields"
import { ArrowLeft, Check, CheckCircle2, Copy, Download, Loader2, Mail, XCircle } from "lucide-react"
import type { SerializedProduct } from "@/components/contact-quotes"
import { quoteStatusConfig, quoteSteps, type QuoteStatus } from "@/lib/status-config"
import { renderQuotePdf } from "@/lib/quote-mailer"
import { QuoteLockNotice } from "@/components/quote-lock"
import { QuoteReminderButton } from "@/components/quote-reminder-button"
import { QuoteConvertDialog } from "@/components/quote-convert-dialog"
import { dayKey, defaultValidUntil, validityLabel } from "@/lib/quote-terms"
import { QuotePricingMode, switchPricingMode } from "@/components/quote-pricing-mode"
import { formatQuantity, parseQuantity } from "@/lib/quantity"

type QuoteData = {
  id: string
  number: string
  title: string | null
  status: QuoteStatus
  contactId: string
  issuedAt: string
  createdAt: string
  dailyRate: string | null
  validUntil: string | null
  vatMention: boolean
  vatTreatment?: string | null
  paymentTerms: string | null
  executionDelay: string | null
  notes: string | null
  sentAt: string | null
  acceptedAt: string | null
  rejectedAt: string | null
  reminderCount: number
  lastReminderAt: string | null
  lines: { label: string; unitPrice: string; quantity: number; productId: string | null; vatRate?: number | null }[]
}
type Slot = "a" | "b"

function formatLongDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(new Date(iso))
}



export function QuoteEditorPage({
  quote,
  contact,
  issuer,
  products,
  specifications,
  invoices,
  defaults,
}: {
  quote: QuoteData
  contact: PDFContactInfo & { id: string }
  issuer: PDFIssuerInfo
  products: SerializedProduct[]
  specifications: SpecificationListItem[]
  invoices: QuoteInvoice[]
  defaults: QuoteDefaults
}) {
  const router = useRouter()

  const [title, setTitle] = useState(quote.title ?? "")
  const [status, setStatus] = useState<QuoteStatus>(quote.status)
  const [lines, setLines] = useState<LineState[]>(() => toLineStates(quote.lines))
  const [issuedAt, setIssuedAt] = useState(quote.issuedAt.slice(0, 10))
  const [perDay, setPerDay] = useState(quote.dailyRate !== null)
  const [dailyRate, setDailyRate] = useState(quote.dailyRate ?? "")
  const [validUntil, setValidUntil] = useState(quote.validUntil ? quote.validUntil.slice(0, 10) : "")
  const [paymentTerms, setPaymentTerms] = useState(quote.paymentTerms ?? "")
  const [executionDelay, setExecutionDelay] = useState(quote.executionDelay ?? "")
  const [notes, setNotes] = useState(quote.notes ?? "")
  const [forceEdit, setForceEdit] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [duplicating, setDuplicating] = useState(false)
  const [acceptOpen, setAcceptOpen] = useState(false)
  const [signedAt, setSignedAt] = useState(dayKey(new Date()))
  const [deciding, setDeciding] = useState(false)
  // Devis envoyé : contenu verrouillé (statut seul modifiable), sauf « Modifier quand même ».
  const locked = quote.status !== "DRAFT" && !forceEdit
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [converting, setConverting] = useState(false)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [emailPreview, setEmailPreview] = useState<EmailPreview | null>(null)

  // Au TJM, le prix unitaire de chaque ligne est le TJM.
  const priceOf = (l: LineState) => (perDay ? dailyRate : l.unitPrice)

  const vat = useVat({ contactId: contact.id, issuedAt, saved: quote, lines: pricedLines(lines, priceOf) })

  function buildPdfData(): PDFQuoteData {
    return {
      number: quote.number,
      title: title.trim() || null,
      createdAt: issuedAt || quote.issuedAt,
      dailyRate: perDay ? dailyRate || "0" : null,
      validUntil: validUntil || null,
      vatTreatment: vat.treatment,
      paymentTerms: paymentTerms.trim() || null,
      executionDelay: executionDelay.trim() || null,
      notes: notes.trim() || null,
      lines: lines
        .filter((l) => l.label.trim())
        .map((l) => ({
          label: l.label,
          unitPrice: priceOf(l) || "0",
          quantity: parseQuantity(l.quantity) ?? 1,
          vatRate: vat.rateOf(l),
        })),
    }
  }

  function buildSaveData() {
    return {
      title: title.trim() || undefined,
      status,
      issuedAt: issuedAt || null,
      dailyRate: perDay ? parseFloat(dailyRate) || null : null,
      validUntil: validUntil || "",
      ...vat.input,
      paymentTerms,
      executionDelay,
      notes,
      force: forceEdit || undefined,
      lines: toLineInputs(lines, vat.rateOf, priceOf),
    }
  }

  function handlePerDayChange(next: boolean) {
    const switched = switchPricingMode(next, lines, dailyRate)
    setLines(switched.lines)
    setDailyRate(switched.dailyRate)
    setPerDay(next)
  }

  async function handleSave() {
    setSaving(true)
    setSaved(false)
    setSaveError(null)
    try {
      await updateQuote(quote.id, quote.contactId, buildSaveData())
      setForceEdit(false)
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  /** Enregistre les modifications en cours d'un brouillon (ou d'un devis déverrouillé) avant une action. */
  async function saveIfEditable() {
    if (!locked) await updateQuote(quote.id, quote.contactId, buildSaveData())
  }

  /** Revient au contenu enregistré et reverrouille le devis. */
  function relock() {
    setForceEdit(false)
    setTitle(quote.title ?? "")
    setStatus(quote.status)
    setIssuedAt(quote.issuedAt.slice(0, 10))
    setValidUntil(quote.validUntil ? quote.validUntil.slice(0, 10) : "")
    vat.reset()
    setPaymentTerms(quote.paymentTerms ?? "")
    setExecutionDelay(quote.executionDelay ?? "")
    setNotes(quote.notes ?? "")
    setPerDay(quote.dailyRate !== null)
    setDailyRate(quote.dailyRate ?? "")
    setLines(toLineStates(quote.lines))
  }

  async function handleConvert(options: { mode: ConvertMode; percent?: number; force?: boolean }) {
    setConverting(true)
    try {
      // Enregistre d'abord les modifications en cours pour que la facture reprenne les lignes affichées.
      await saveIfEditable()
      const created = await convertQuoteToInvoice(quote.id, options)
      router.push(`/dashboard/contacts/${created.contactId}/invoices/${created.id}`)
    } finally {
      setConverting(false)
    }
  }

  async function handleDuplicate() {
    setDuplicating(true)
    setSendError(null)
    try {
      const created = await duplicateQuote(quote.id)
      router.push(`/dashboard/contacts/${created.contactId}/quotes/${created.id}`)
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err))
      setDuplicating(false)
    }
  }

  async function handleDecision(next: "ACCEPTED" | "REJECTED") {
    setDeciding(true)
    setSendError(null)
    try {
      await setQuoteStatus(quote.id, next, next === "ACCEPTED" ? signedAt : null)
      setStatus(next)
      setAcceptOpen(false)
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeciding(false)
    }
  }

  function handleIssuedAtChange(next: string) {
    // La validité suit la date d'émission tant que le devis est un brouillon.
    if (next && issuedAt && validUntil === defaultValidUntil(issuedAt, defaults.validityDays)) {
      setValidUntil(defaultValidUntil(next, defaults.validityDays))
    }
    setIssuedAt(next)
  }

  async function handleDownload() {
    setDownloading(true)
    try {
      const bytes = await renderQuotePdf({ pdfData: buildPdfData(), contact, issuer })
      const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }))
      const a = document.createElement("a")
      a.href = url
      a.download = `${quote.number}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } finally {
      setDownloading(false)
    }
  }

  async function handleSendEmail() {
    if (!contact.email) return

    setPreviewing(true)
    setSendError(null)
    try {
      // Persiste les modifications en cours avant l'envoi, pour que le PDF
      // joint corresponde à ce qui est affiché ici.
      await saveIfEditable()
      setEmailPreview(await previewQuoteEmail(quote.id))
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Échec de l'aperçu")
    } finally {
      setPreviewing(false)
    }
  }

  async function handleConfirmSend(draft: Required<EmailDraft>) {
    setSending(true)
    setSendError(null)
    try {
      await sendQuoteByEmail(quote.id, draft)
      setEmailPreview(null)
      setSent(true)
      router.refresh()
      setTimeout(() => setSent(false), 2500)
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Échec de l'envoi")
    } finally {
      setSending(false)
    }
  }

  // Dual-iframe PDF viewer: one iframe is visible, the other pre-loads the next PDF
  // silently in the background. On load, we swap z-index — zero flash.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  const [frameUrls, setFrameUrls] = useState<{ a: string; b: string }>({ a: "", b: "" })
  const [visible, setVisible] = useState<Slot>("a")
  const [generating, setGenerating] = useState(false)

  const visibleRef = useRef<Slot>("a")
  const pendingRef = useRef<Slot | null>(null)
  const genIdRef = useRef(0)
  const toRevokeRef = useRef<string[]>([])
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const initializedRef = useRef(false)
  const frameUrlsRef = useRef({ a: "", b: "" })

  async function generatePdf(data: PDFQuoteData) {
    const genId = ++genIdRef.current
    setGenerating(true)
    const blob = await pdf(
      <QuotePDFDocument quote={data} contact={contact} issuer={issuer} />
    ).toBlob()
    if (genId !== genIdRef.current) return
    const url = URL.createObjectURL(blob)
    const next: Slot = visibleRef.current === "a" ? "b" : "a"
    pendingRef.current = next
    setFrameUrls((prev) => {
      if (prev[next]) toRevokeRef.current.push(prev[next])
      const updated = { ...prev, [next]: url }
      frameUrlsRef.current = updated
      return updated
    })
    setGenerating(false)
  }

  useEffect(() => {
    if (!mounted) return
    generatePdf(buildPdfData())
    initializedRef.current = true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted])

  useEffect(() => {
    if (!initializedRef.current) return
    if (debounceRef.current) clearTimeout(debounceRef.current)
    const data = buildPdfData()
    debounceRef.current = setTimeout(() => generatePdf(data), 700)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, lines, issuedAt, perDay, dailyRate, validUntil, vat.treatment, vat.defaultRate, paymentTerms, executionDelay, notes])

  function onFrameLoad(slot: Slot) {
    if (pendingRef.current !== slot) return
    visibleRef.current = slot
    setVisible(slot)
    pendingRef.current = null
    toRevokeRef.current.forEach((u) => URL.revokeObjectURL(u))
    toRevokeRef.current = []
  }

  useEffect(
    () => () => {
      Object.values(frameUrlsRef.current).forEach((u) => u && URL.revokeObjectURL(u))
    },
    []
  )

  const { label: statusLabel, variant: statusVariant } = quoteStatusConfig[status]
  const contactName =
    contact.firstName && contact.lastName
      ? `${contact.firstName} ${contact.lastName}`
      : contact.company ?? contact.email ?? "Client"

  return (
    <div className="flex flex-col h-full">
      <div className="shrink-0 border-b bg-background px-6 pt-3 pb-5">
        <div className="flex items-center justify-between gap-4">
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2.5 gap-1.5 text-muted-foreground hover:text-foreground"
            asChild
          >
            <Link href={`/dashboard/contacts/${contact.id}`}>
              <ArrowLeft className="size-4" />
              Retour aux devis
            </Link>
          </Button>

          <div className="flex items-center gap-2">
            {sendError && <span className="text-xs text-destructive">{sendError}</span>}
            {quote.status === "SENT" && (
              <QuoteReminderButton
                quoteId={quote.id}
                reminderCount={quote.reminderCount}
                hasEmail={!!contact.email}
              />
            )}
            {quote.status !== "DRAFT" && (
              <Button
                size="sm"
                variant="outline"
                onClick={handleDuplicate}
                disabled={duplicating}
                title="Nouveau devis brouillon avec le même contenu (nouvelle version de l'offre)"
              >
                {duplicating ? <Loader2 className="size-3.5 mr-1.5 animate-spin" /> : <Copy className="size-3.5 mr-1.5" />}
                Dupliquer
              </Button>
            )}
            <QuoteConvertDialog
              contactId={contact.id}
              total={vat.totals.ht}
              invoices={invoices}
              defaultDepositRate={defaults.depositRate}
              disabled={converting || !lines.some((l) => l.label.trim())}
              onConvert={handleConvert}
            />
            <Button
              size="sm"
              variant="outline"
              onClick={handleDownload}
              disabled={downloading}
            >
              {downloading ? (
                <Loader2 className="size-3.5 mr-1.5 animate-spin" />
              ) : (
                <Download className="size-3.5 mr-1.5" />
              )}
              {downloading ? "Génération…" : "Télécharger"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={handleSendEmail}
              disabled={previewing || sending || !contact.email}
              title={!contact.email ? "Le contact n'a pas d'adresse e-mail" : undefined}
            >
              {previewing || sending ? (
                <Loader2 className="size-3.5 mr-1.5 animate-spin" />
              ) : sent ? (
                <CheckCircle2 className="size-3.5 mr-1.5 text-green-500" />
              ) : (
                <Mail className="size-3.5 mr-1.5" />
              )}
              {previewing ? "Aperçu…" : sending ? "Envoi…" : sent ? "Envoyé" : "Envoyer par e-mail"}
            </Button>
            <EmailPreviewDialog
              preview={emailPreview}
              sending={sending}
              error={sendError}
              onRefresh={(draft) => previewQuoteEmail(quote.id, draft)}
              onConfirm={handleConfirmSend}
              onClose={() => setEmailPreview(null)}
            />
            {saveError && <span className="max-w-64 text-xs text-destructive">{saveError}</span>}
            <Button size="sm" onClick={handleSave} disabled={saving}>
              {saving ? (
                <Loader2 className="size-3.5 mr-1.5 animate-spin" />
              ) : saved ? (
                <CheckCircle2 className="size-3.5 mr-1.5 text-green-500" />
              ) : null}
              {saving ? "Enregistrement…" : saved ? "Enregistré" : "Enregistrer"}
            </Button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <h1 className="num text-[30px] leading-none font-light tracking-tight">{quote.number}</h1>
              <Badge variant={statusVariant}>{statusLabel}</Badge>
            </div>
            <p className="mt-2 truncate text-[14px] text-muted-foreground">
              {contactName} · <span className="num">{formatCurrency(vat.totals.ttc)}</span>{vat.taxed && " TTC"}
              {issuedAt && <> · émis le {formatLongDate(issuedAt)}</>}
              {validUntil && <> · valable jusqu&apos;au {formatLongDate(validUntil)}</>}
            </p>
            <p className="mt-1 text-[12.5px] text-muted-foreground">
              {[
                quote.sentAt ? `Envoyé le ${formatLongDate(quote.sentAt)}` : null,
                quote.status === "SENT" ? validityLabel(quote.validUntil) : null,
                quote.reminderCount > 0
                  ? `${quote.reminderCount} relance${quote.reminderCount > 1 ? "s" : ""}${
                      quote.lastReminderAt ? `, la dernière le ${formatLongDate(quote.lastReminderAt)}` : ""
                    }`
                  : null,
                quote.status === "ACCEPTED" && quote.acceptedAt ? `Bon pour accord du ${formatLongDate(quote.acceptedAt)}` : null,
                quote.status === "REJECTED" && quote.rejectedAt ? `Refusé le ${formatLongDate(quote.rejectedAt)}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <StatusSteps
            {...quoteSteps(status)}
            className="hidden rounded-xl border bg-muted/50 px-4 py-2.5 lg:flex"
          />
        </div>

        <QuoteLockNotice
          className="mt-4"
          status={quote.status}
          unlocked={forceEdit}
          onUnlock={() => setForceEdit(true)}
          onRelock={relock}
        />

        <Dialog open={acceptOpen} onOpenChange={(v) => !deciding && setAcceptOpen(v)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Devis accepté</DialogTitle>
              <DialogDescription>
                Indiquez la date du « Bon pour accord » signé par votre client. Gardez le devis signé dans les
                documents du contact : c&apos;est votre preuve de commande.
              </DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel>Date de signature</FieldLabel>
              <input
                type="date"
                value={signedAt}
                onChange={(e) => setSignedAt(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              />
            </Field>
            <DialogFooter>
              <Button variant="outline" onClick={() => setAcceptOpen(false)} disabled={deciding}>
                Annuler
              </Button>
              <Button onClick={() => handleDecision("ACCEPTED")} disabled={deciding || !signedAt}>
                {deciding && <Loader2 className="size-3.5 mr-1.5 animate-spin" />}
                Marquer accepté
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <div className="flex flex-1 min-h-0">
        <div className="w-96 shrink-0 border-r flex flex-col overflow-y-auto bg-background">
          <div className="p-5 space-y-5">
            <fieldset disabled={locked} className="min-w-0 space-y-5">
            <Field>
              <FieldLabel>Objet *</FieldLabel>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex : Prestation développement site web"
                required
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>Date d’émission</FieldLabel>
                <input
                  type="date"
                  value={issuedAt}
                  onChange={(e) => handleIssuedAtChange(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50"
                />
              </Field>
              <Field>
                <FieldLabel>Valable jusqu’au</FieldLabel>
                <input
                  type="date"
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50"
                />
              </Field>
            </div>
            </fieldset>

            <Field>
              <FieldLabel>Statut</FieldLabel>
              <Select value={status} onValueChange={(v) => setStatus(v as QuoteStatus)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {!locked && <SelectItem value="DRAFT">Brouillon</SelectItem>}
                  <SelectItem value="SENT">Envoyé</SelectItem>
                  <SelectItem value="ACCEPTED">Accepté</SelectItem>
                  <SelectItem value="REJECTED">Refusé</SelectItem>
                  <SelectItem value="EXPIRED">Expiré</SelectItem>
                </SelectContent>
              </Select>
              {(quote.status === "SENT" || quote.status === "EXPIRED") && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSignedAt(dayKey(new Date()))
                      setAcceptOpen(true)
                    }}
                    disabled={deciding}
                  >
                    <Check className="size-3.5 mr-1.5 text-green-600" />
                    Accepté
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleDecision("REJECTED")}
                    disabled={deciding}
                  >
                    <XCircle className="size-3.5 mr-1.5 text-destructive" />
                    Refusé
                  </Button>
                </div>
              )}
            </Field>

            {invoices.length > 0 && (
              <div className="rounded-lg border bg-muted/40 px-3 py-2">
                <p className="mb-1 text-xs font-medium text-muted-foreground">Factures liées</p>
                <ul className="space-y-0.5 text-sm">
                  {invoices.map((inv) => (
                    <li key={inv.id} className="flex justify-between gap-3">
                      <Link
                        href={`/dashboard/contacts/${contact.id}/invoices/${inv.id}`}
                        className="font-mono text-xs hover:underline"
                      >
                        {inv.number}
                      </Link>
                      <span className="text-xs text-muted-foreground">
                        {inv.type === "DEPOSIT" ? "Acompte" : inv.type === "BALANCE" ? "Solde" : "Facture"} ·{" "}
                        <span className="num">{formatCurrency(inv.total)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <Separator />

            <fieldset disabled={locked} className="min-w-0">
              <VatTreatmentField vat={vat} issuedAt={issuedAt} />
            </fieldset>

            <Separator />

            <fieldset disabled={locked} className="min-w-0 space-y-4">
              <h3 className="text-sm font-medium">Conditions de l’offre</h3>
              <Field>
                <FieldLabel>Délai d’exécution</FieldLabel>
                <Input
                  value={executionDelay}
                  onChange={(e) => setExecutionDelay(e.target.value)}
                  placeholder="Ex : début le 5 janvier, livraison sous 4 semaines"
                />
              </Field>
              <Field>
                <FieldLabel>Conditions de paiement</FieldLabel>
                <Textarea
                  rows={2}
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                  placeholder="Ex : 30 % d’acompte à la commande, solde à la livraison"
                />
              </Field>
              <Field>
                <FieldLabel>Conditions particulières</FieldLabel>
                <Textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ex : frais de déplacement inclus, assurance RC Pro n° …"
                />
              </Field>
            </fieldset>

            <Separator />

            <LinkedSpecifications
              contactId={contact.id}
              link={{ quoteId: quote.id }}
              documentNumber={quote.number}
              specifications={specifications}
            />

            <Separator />

            <fieldset disabled={locked} className="min-w-0 space-y-3">
              <QuotePricingMode
                perDay={perDay}
                dailyRate={dailyRate}
                onPerDayChange={handlePerDayChange}
                onDailyRateChange={setDailyRate}
              />

              <LineItemsEditor
                lines={lines}
                setLines={setLines}
                products={products}
                dailyRate={perDay ? dailyRate : undefined}
                rateOf={vat.taxed ? vat.rateOf : undefined}
                footer={
                  <div className="flex items-end gap-3">
                    {perDay && (
                      <span className="text-sm text-muted-foreground">
                        {formatQuantity(lines.reduce((s, l) => s + (parseQuantity(l.quantity) ?? 0), 0))} j
                      </span>
                    )}
                    <VatTotalsSummary totals={vat.totals} taxed={vat.taxed} />
                  </div>
                }
              />
            </fieldset>
          </div>
        </div>

        <div className="relative flex-1 min-w-0 bg-muted/30">
          {!mounted ? (
            <div className="flex h-full items-center justify-center">
              <p className="text-sm text-muted-foreground">Chargement…</p>
            </div>
          ) : (
            <>
              {(["a", "b"] as Slot[]).map((slot) =>
                frameUrls[slot] ? (
                  <iframe
                    key={slot}
                    src={frameUrls[slot]}
                    onLoad={() => onFrameLoad(slot)}
                    style={{
                      position: "absolute",
                      inset: 0,
                      width: "100%",
                      height: "100%",
                      border: "none",
                      zIndex: visible === slot ? 1 : 0,
                    }}
                    title={`pdf-${slot}`}
                  />
                ) : null
              )}

              {generating && (
                <div className="absolute top-3 right-4 z-10 flex items-center gap-1.5 rounded-full bg-background/90 px-2.5 py-1 text-xs text-muted-foreground shadow-sm backdrop-blur-sm border">
                  <Loader2 className="size-3 animate-spin" />
                  Mise à jour…
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
