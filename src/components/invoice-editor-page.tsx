import { useState, useEffect, useRef } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { pdf } from "@react-pdf/renderer"
import { InvoicePDFDocument } from "./invoice-pdf-document"
import { renderInvoiceFacturX } from "@/lib/invoice-mailer"
import { facturXData, OPERATION_NATURES, operationNatureLabel, defaultOperationNature } from "@/lib/einvoice"
import type { PDFInvoiceContactInfo, PDFInvoiceIssuerInfo, PDFInvoiceData } from "./invoice-pdf-document"
import { updateInvoice, sendInvoiceByEmail, previewInvoiceEmail, createCreditNote } from "@/app/actions/invoices"
import { EmailPreviewDialog, type EmailPreview } from "@/components/email-preview-dialog"
import type { EmailDraft } from "@/lib/email-draft"
import { Badge } from "@/components/ui/badge"
import { StatusSteps } from "@/components/status-steps"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { LineItemsEditor, formatCurrency, toLineInputs, toLineStates, type LineState } from "@/components/line-items"
import { VatTotalsSummary, VatTreatmentField, pricedLines, useVat } from "@/components/vat-fields"
import { ArrowLeft, CheckCircle2, Download, Loader2, Mail, Repeat, Undo2 } from "lucide-react"
import type { SerializedInvoiceProduct } from "@/components/contact-invoices"
import { invoiceStatusConfig, invoiceSteps, type InvoiceStatus } from "@/lib/status-config"
import { facturXWarnings } from "@/lib/facturx-xml"
import { LinkedSpecifications } from "@/components/linked-specifications"
import { InvoiceLockNotice } from "@/components/invoice-lock"
import { InvoiceReminderButton } from "@/components/invoice-reminder-button"
import { DuplicateInvoiceButton } from "@/components/duplicate-invoice-dialog"
import type { SpecificationListItem } from "@/app/actions/specifications"
import { addDays, daysBetween } from "@/lib/recurring"
import { dayKey } from "@/lib/quote-terms"
import { parseQuantity } from "@/lib/quantity"

type InvoiceData = {
  id: string
  number: string
  type?: string
  title: string | null
  vatMention: boolean
  vatTreatment?: string | null
  status: InvoiceStatus
  contactId: string
  issuedAt: string
  createdAt: string
  dueDate: string | null
  reminderCount?: number
  operationNature?: string | null
  deliveryAddress?: string | null
  deliveryPostalCode?: string | null
  deliveryCity?: string | null
  deliveryCountry?: string | null
  recurringInvoiceId?: string | null
  creditedInvoice?: { number: string; issuedAt: string } | null
  lines: { label: string; unitPrice: string; quantity: number; productId: string | null; vatRate?: number | null }[]
}

type DeliveryState = { address: string; postalCode: string; city: string; country: string }

function deliveryOf(invoice: InvoiceData): DeliveryState {
  return {
    address: invoice.deliveryAddress ?? "",
    postalCode: invoice.deliveryPostalCode ?? "",
    city: invoice.deliveryCity ?? "",
    country: invoice.deliveryCountry ?? "",
  }
}
type Slot = "a" | "b"




export function InvoiceEditorPage({
  invoice,
  contact,
  issuer,
  products,
  specifications,
  duplicatedFrom = null,
}: {
  invoice: InvoiceData
  contact: PDFInvoiceContactInfo & { id: string }
  issuer: PDFInvoiceIssuerInfo
  products: SerializedInvoiceProduct[]
  specifications: SpecificationListItem[]
  /** Numéro de la facture source quand on arrive juste après une duplication. */
  duplicatedFrom?: string | null
}) {
  const router = useRouter()

  const [title, setTitle] = useState(invoice.title ?? "")
  const [status, setStatus] = useState<InvoiceStatus>(invoice.status)
  const [issuedAt, setIssuedAt] = useState(invoice.issuedAt.slice(0, 10))
  const [dueDate, setDueDate] = useState(invoice.dueDate ? invoice.dueDate.slice(0, 10) : "")
  const [lines, setLines] = useState<LineState[]>(() => toLineStates(invoice.lines))
  // "" = nature déduite du type d'activité (Paramètres > Fiscalité).
  const [operationNature, setOperationNature] = useState(invoice.operationNature ?? "")
  const [delivery, setDelivery] = useState<DeliveryState>(deliveryOf(invoice))
  const [showDelivery, setShowDelivery] = useState(Boolean(invoice.deliveryAddress))
  // Facture émise : contenu verrouillé tant qu'on n'a pas choisi « Modifier quand même ».
  const [forceEdit, setForceEdit] = useState(false)
  const locked = invoice.status !== "DRAFT" && !forceEdit
  const statusLocked = locked && invoice.status === "PAID"
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [emailPreview, setEmailPreview] = useState<EmailPreview | null>(null)
  const [crediting, setCrediting] = useState(false)
  const [creditOpen, setCreditOpen] = useState(false)
  const isCreditNote = invoice.type === "CREDIT_NOTE"
  // Avoir possible sur une facture émise (enregistrée hors brouillon), pas sur un avoir.
  const canCredit = !isCreditNote && invoice.status !== "DRAFT"

  // Brouillon préparé par une facture récurrente : le bandeau reste jusqu'à l'envoi.
  const fromRecurring = Boolean(invoice.recurringInvoiceId) && (invoice.status === "DRAFT" || sentTo !== null)
  const today = dayKey(new Date())
  const outdated = fromRecurring && invoice.status === "DRAFT" && issuedAt !== "" && issuedAt < today

  /** Émission aujourd'hui, avec le même délai de paiement. */
  function dateToday() {
    if (dueDate) setDueDate(addDays(today, daysBetween(issuedAt, dueDate)))
    setIssuedAt(today)
  }

  async function handleCreditNote() {
    setCrediting(true)
    setSendError(null)
    try {
      const created = await createCreditNote(invoice.id)
      router.push(`/dashboard/contacts/${created.contactId}/invoices/${created.id}`)
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err))
      setCrediting(false)
      setCreditOpen(false)
    }
  }

  const vat = useVat({
    contactId: contact.id,
    issuedAt,
    nature: operationNature,
    saved: invoice,
    lines: pricedLines(lines, (l) => l.unitPrice),
  })

  function buildPdfData(): PDFInvoiceData {
    return {
      number: invoice.number,
      type: invoice.type,
      title: title.trim() || null,
      issuedAt: issuedAt || invoice.issuedAt,
      dueDate: dueDate || null,
      vatTreatment: vat.treatment,
      lines: lines
        .filter((l) => l.label.trim())
        .map((l) => ({
          label: l.label,
          unitPrice: l.unitPrice || "0",
          quantity: parseQuantity(l.quantity) ?? 1,
          vatRate: vat.rateOf(l),
        })),
      operationNature: operationNature || null,
      delivery: showDelivery && delivery.address.trim()
        ? {
            address: delivery.address.trim(),
            postalCode: delivery.postalCode.trim() || null,
            city: delivery.city.trim() || null,
            country: delivery.country.trim().toUpperCase() || null,
          }
        : null,
      creditedInvoice: invoice.creditedInvoice ?? null,
    }
  }

  /** Champs facture électronique envoyés à l'enregistrement. */
  function einvoicingInput() {
    const d = showDelivery ? delivery : { address: "", postalCode: "", city: "", country: "" }
    return { operationNature, delivery: d }
  }

  function buildSaveData() {
    return {
      force: forceEdit,
      ...einvoicingInput(),
      title: title.trim() || undefined,
      status,
      ...vat.input,
      issuedAt: issuedAt || undefined,
      dueDate: dueDate || null,
      lines: toLineInputs(lines, vat.rateOf),
    }
  }

  const einvoiceWarnings = facturXWarnings(facturXData(buildPdfData(), contact, issuer))

  /** Revient aux valeurs enregistrées (annulation d'une modification forcée). */
  function relock() {
    setTitle(invoice.title ?? "")
    setStatus(invoice.status)
    setIssuedAt(invoice.issuedAt.slice(0, 10))
    setDueDate(invoice.dueDate ? invoice.dueDate.slice(0, 10) : "")
    vat.reset()
    setOperationNature(invoice.operationNature ?? "")
    setDelivery(deliveryOf(invoice))
    setShowDelivery(Boolean(invoice.deliveryAddress))
    setLines(toLineStates(invoice.lines))
    setForceEdit(false)
  }

  async function handleSave() {
    setSaving(true)
    setSaved(false)
    setSendError(null)
    try {
      await updateInvoice(invoice.id, invoice.contactId, buildSaveData())
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err))
      setSaving(false)
      return
    }
    setSaving(false)
    setSaved(true)
    setForceEdit(false)
    router.refresh()
    setTimeout(() => setSaved(false), 2500)
  }

  async function handleDownload() {
    setDownloading(true)
    try {
      const rendered = await renderInvoiceFacturX({ pdfData: buildPdfData(), contact, issuer })
      const facturXBytes = await rendered.facturX()
      const url = URL.createObjectURL(
        new Blob([facturXBytes.buffer as ArrayBuffer], { type: "application/pdf" })
      )
      const a = document.createElement("a")
      a.href = url
      a.download = `${invoice.number}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err))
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
      // généré côté serveur corresponde à ce qui est affiché ici.
      await updateInvoice(invoice.id, invoice.contactId, buildSaveData())
      setEmailPreview(await previewInvoiceEmail(invoice.id))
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
      await sendInvoiceByEmail(invoice.id, draft)
      // Le brouillon vient d'être émis avec son numéro définitif.
      setStatus((s) => (s === "DRAFT" ? "SENT" : s))
      setSentTo(emailPreview?.to ?? contact.email ?? "")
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

  // Dual-iframe PDF viewer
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

  async function generatePdf(data: PDFInvoiceData) {
    const genId = ++genIdRef.current
    setGenerating(true)
    const blob = await pdf(
      <InvoicePDFDocument invoice={data} contact={contact} issuer={issuer} />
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
  }, [title, lines, issuedAt, dueDate, vat.treatment, vat.defaultRate, operationNature, delivery, showDelivery])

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

  const { label: statusLabel, variant: statusVariant } = invoiceStatusConfig[status]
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
              Retour aux factures
            </Link>
          </Button>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {sendError && <span className="text-xs text-destructive">{sendError}</span>}
            {!isCreditNote && <DuplicateInvoiceButton invoice={invoice} contactId={contact.id} />}
            {!isCreditNote && !invoice.recurringInvoiceId && (
              <Button size="sm" variant="outline" title="En faire une facture récurrente" asChild>
                <Link href={`/dashboard/administratif/recurrentes?facture=${invoice.id}`}>
                  <Repeat className="size-3.5 mr-1.5" />
                  Répéter
                </Link>
              </Button>
            )}
            {canCredit && (
              <Dialog open={creditOpen} onOpenChange={(v) => !crediting && setCreditOpen(v)}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline">
                    <Undo2 className="size-3.5 mr-1.5" />
                    Créer un avoir
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Créer un avoir</DialogTitle>
                    <DialogDescription>
                      Un avoir brouillon sera créé sur la facture{" "}
                      <span className="font-medium text-foreground">{invoice.number}</span>, avec toutes ses
                      lignes en négatif. Vous pourrez les ajuster pour un avoir partiel avant de l'envoyer.
                      {invoice.status !== "PAID" &&
                        " Une fois l'avoir total émis, la facture impayée passe en « Annulée »."}
                    </DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setCreditOpen(false)} disabled={crediting}>
                      Annuler
                    </Button>
                    <Button onClick={handleCreditNote} disabled={crediting}>
                      {crediting && <Loader2 className="size-3.5 mr-1.5 animate-spin" />}
                      {crediting ? "Création…" : "Créer l'avoir"}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            )}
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
            {!isCreditNote && (invoice.status === "SENT" || invoice.status === "OVERDUE") && (
              <InvoiceReminderButton
                invoiceId={invoice.id}
                reminderCount={invoice.reminderCount ?? 0}
                hasEmail={!!contact.email}
              />
            )}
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
              onRefresh={(draft) => previewInvoiceEmail(invoice.id, draft)}
              onConfirm={handleConfirmSend}
              onClose={() => setEmailPreview(null)}
            />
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
              <h1 className="num text-[30px] leading-none font-light tracking-tight">{invoice.number}</h1>
              {isCreditNote && <Badge variant="outline">Avoir</Badge>}
              <Badge variant={statusVariant}>{statusLabel}</Badge>
            </div>
            <p className="mt-2 truncate text-[14px] text-muted-foreground">
              {contactName} · <span className="num">{formatCurrency(vat.totals.ttc)}</span>{vat.taxed && " TTC"}
              {issuedAt && <> · émise le {new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(new Date(issuedAt))}</>}
            </p>
            {invoice.status === "DRAFT" && (
              <p className="mt-1 text-[13px] text-muted-foreground">
                Numéro provisoire : le numéro définitif est attribué à l&apos;émission ou à l&apos;envoi par e-mail, à la suite de la dernière facture.
              </p>
            )}
          </div>
          <StatusSteps
            {...invoiceSteps(status)}
            className="hidden rounded-xl border bg-muted/50 px-4 py-2.5 lg:flex"
          />
        </div>

        {(duplicatedFrom || fromRecurring) && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3">
            {sentTo ? (
              <p className="flex items-center gap-2 text-sm">
                <CheckCircle2 className="size-4 text-green-600 dark:text-green-400" />
                Facture envoyée à {sentTo}, PDF joint.
              </p>
            ) : (
              <>
                <p className="text-sm">
                  {duplicatedFrom ? (
                    <>
                      Brouillon créé à partir de <span className="num font-medium">{duplicatedFrom}</span>.
                    </>
                  ) : (
                    "Brouillon préparé par une facture récurrente."
                  )}{" "}
                  Vérifiez les libellés et les dates, puis envoyez-la.
                </p>
                {outdated && (
                  <Button size="sm" variant="outline" className="ml-auto" onClick={dateToday}>
                    Dater d&apos;aujourd&apos;hui
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={handleSendEmail}
                  disabled={previewing || sending || !contact.email}
                  title={!contact.email ? "Le contact n'a pas d'adresse e-mail" : undefined}
                >
                  {previewing || sending ? (
                    <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <Mail className="size-3.5 mr-1.5" />
                  )}
                  Envoyer par e-mail
                </Button>
              </>
            )}
          </div>
        )}

        <InvoiceLockNotice
          className="mt-4"
          status={invoice.status}
          unlocked={forceEdit}
          onUnlock={() => setForceEdit(true)}
          onRelock={relock}
        />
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
            </fieldset>

            <Field>
              <FieldLabel>Statut</FieldLabel>
              <Select
                value={status}
                onValueChange={(v) => setStatus(v as InvoiceStatus)}
                disabled={statusLocked}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {!locked && <SelectItem value="DRAFT">Brouillon</SelectItem>}
                  <SelectItem value="SENT">Envoyée</SelectItem>
                  <SelectItem value="PAID">Payée</SelectItem>
                  <SelectItem value="OVERDUE">En retard</SelectItem>
                  <SelectItem value="CANCELLED">Annulée</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <fieldset disabled={locked} className="min-w-0 space-y-5">
            <Field>
              <FieldLabel>Date d’émission</FieldLabel>
              <input
                type="date"
                value={issuedAt}
                onChange={(e) => setIssuedAt(e.target.value)}
                required
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50"
              />
            </Field>

            <Field>
              <FieldLabel>Échéance de paiement</FieldLabel>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50"
              />
            </Field>

            <VatTreatmentField vat={vat} issuedAt={issuedAt} />

            <Field>
              <FieldLabel>Nature de l’opération</FieldLabel>
              <Select value={operationNature || "DEFAULT"} onValueChange={(v) => setOperationNature(v === "DEFAULT" ? "" : v)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DEFAULT">
                    Selon mon activité ({operationNatureLabel(defaultOperationNature(issuer.activityType)).toLowerCase()})
                  </SelectItem>
                  {OPERATION_NATURES.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <label className="flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showDelivery}
                onChange={(e) => setShowDelivery(e.target.checked)}
                className="size-4 rounded border-input accent-primary"
              />
              <span className="text-sm">Adresse de livraison différente de celle du client</span>
            </label>
            {showDelivery && (
              <div className="space-y-2">
                <Input
                  value={delivery.address}
                  onChange={(e) => setDelivery((d) => ({ ...d, address: e.target.value }))}
                  placeholder="Rue"
                />
                <div className="flex gap-2">
                  <Input
                    className="w-24"
                    value={delivery.postalCode}
                    onChange={(e) => setDelivery((d) => ({ ...d, postalCode: e.target.value }))}
                    placeholder="Code postal"
                  />
                  <Input
                    value={delivery.city}
                    onChange={(e) => setDelivery((d) => ({ ...d, city: e.target.value }))}
                    placeholder="Ville"
                  />
                  <Input
                    className="w-16"
                    value={delivery.country}
                    onChange={(e) => setDelivery((d) => ({ ...d, country: e.target.value }))}
                    placeholder="FR"
                    maxLength={2}
                  />
                </div>
              </div>
            )}
            </fieldset>

            {einvoiceWarnings.length > 0 && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-1">
                <p className="font-medium">Facture électronique : informations manquantes</p>
                <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                  {einvoiceWarnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <Separator />

            <LinkedSpecifications
              contactId={contact.id}
              link={{ invoiceId: invoice.id }}
              documentNumber={invoice.number}
              specifications={specifications}
            />

            <Separator />

            <fieldset disabled={locked} className="min-w-0 space-y-3">
              <LineItemsEditor
                lines={lines}
                setLines={setLines}
                products={products}
                rateOf={vat.taxed ? vat.rateOf : undefined}
                footer={<VatTotalsSummary totals={vat.totals} taxed={vat.taxed} />}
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
