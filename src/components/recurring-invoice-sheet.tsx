import { useState, type SetStateAction } from "react"
import { Loader2, X } from "lucide-react"
import type { Invoice } from "@/app/actions/invoices"
import type { Product } from "@/app/actions/products"
import { saveRecurringInvoice, type RecurringTemplate } from "@/app/actions/recurring"
import { LineItemsEditor, emptyLine, toLineStates, type LineState } from "@/components/line-items"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { VatTotalsSummary, VatTreatmentField, pricedLines, useVat } from "@/components/vat-fields"
import { OPERATION_NATURES } from "@/lib/einvoice"
import type { RecurringInterval } from "@/lib/enums"
import { parseQuantity } from "@/lib/quantity"
import { dayKey } from "@/lib/quote-terms"
import { daysBetween, firstDateAfter, RECURRING_INTERVALS, textFor, upcomingDates } from "@/lib/recurring"
import { prepareRecurringDrafts } from "@/lib/recurring-runner"
import { vatTreatmentOf, type VatTreatment } from "@/lib/vat"

export type RecurringContact = { id: string; name: string }

/** Contenu initial du formulaire : nouveau, modèle existant ou facture à répéter. */
export type RecurringSource =
  | { kind: "new" }
  | { kind: "template"; template: RecurringTemplate }
  | { kind: "invoice"; invoice: Invoice }

const DEFAULT_PAYMENT_DAYS = 30

type Delivery = { address: string; postalCode: string; city: string; country: string }

const formatDay = (day: string) =>
  new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(new Date(`${day.slice(0, 10)}T12:00:00`))

function repeatedTreatment(invoice: Invoice): VatTreatment | null {
  const treatment = vatTreatmentOf(invoice)
  return treatment === "FRANCHISE" ? null : treatment
}

function initialValues(source: RecurringSource, products: Product[]) {
  const today = dayKey(new Date())
  if (source.kind === "new") {
    return {
      contactId: "",
      title: "",
      interval: "MONTHLY" as RecurringInterval,
      nextDate: today,
      endDate: "",
      paymentDays: String(DEFAULT_PAYMENT_DAYS),
      vatTreatment: null,
      operationNature: "",
      delivery: null,
      lines: [emptyLine()],
    }
  }
  const doc = source.kind === "template" ? source.template : source.invoice
  let interval: RecurringInterval
  let nextDate: string
  let writtenFor: string
  let paymentDays: number | null
  if (source.kind === "template") {
    interval = source.template.interval
    nextDate = source.template.nextDate.slice(0, 10)
    writtenFor = source.template.textDate
    paymentDays = source.template.paymentDays
  } else {
    const { issuedAt, dueDate } = source.invoice
    // Un produit récurrent du catalogue donne la fréquence.
    interval =
      doc.lines.map((l) => products.find((p) => p.id === l.productId)?.recurringInterval).find((i) => i != null) ?? "MONTHLY"
    nextDate = firstDateAfter(issuedAt, interval, today)
    writtenFor = issuedAt
    paymentDays = dueDate ? Math.max(0, daysBetween(issuedAt, dueDate)) : null
  }
  const delivery: Delivery | null = doc.deliveryAddress
    ? {
        address: doc.deliveryAddress,
        postalCode: doc.deliveryPostalCode ?? "",
        city: doc.deliveryCity ?? "",
        country: doc.deliveryCountry ?? "",
      }
    : null
  return {
    contactId: doc.contactId,
    title: textFor(doc.title ?? "", writtenFor, nextDate),
    interval,
    nextDate,
    endDate: source.kind === "template" ? (source.template.endDate?.slice(0, 10) ?? "") : "",
    paymentDays: paymentDays === null ? "" : String(paymentDays),
    // Facture répétée : un régime autre que la franchise est gardé s'il s'écarte
    // de l'habituel du client ; un modèle ne porte que les choix faits à la main.
    vatTreatment: source.kind === "template" ? (doc.vatTreatment as VatTreatment | null) : repeatedTreatment(source.invoice),
    operationNature: doc.operationNature ?? "",
    delivery,
    lines: toLineStates(
      doc.lines.map((l) => ({
        ...l,
        label: textFor(l.label, writtenFor, nextDate),
        unitPrice: String(l.unitPrice),
      }))
    ),
  }
}

/** Panneau de création ou de modification d'une facture récurrente. */
export function RecurringInvoiceSheet({
  source,
  contacts,
  products,
  onClose,
}: {
  source: RecurringSource
  contacts: RecurringContact[]
  products: Product[]
  onClose: () => void
}) {
  const [initial] = useState(() => initialValues(source, products))
  const [contactId, setContactId] = useState(initial.contactId)
  const [title, setTitle] = useState(initial.title)
  const [interval, setInterval] = useState<RecurringInterval>(initial.interval)
  const [nextDate, setNextDate] = useState(initial.nextDate)
  const [endDate, setEndDate] = useState(initial.endDate)
  const [paymentDays, setPaymentDays] = useState(initial.paymentDays)
  const [operationNature, setOperationNature] = useState(initial.operationNature)
  const [delivery, setDelivery] = useState<Delivery | null>(initial.delivery)
  const [lines, setLines] = useState<LineState[]>(initial.lines)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const template = source.kind === "template" ? source.template : null
  const filled = lines.filter((l) => l.label.trim())
  const vat = useVat({
    contactId,
    issuedAt: nextDate,
    nature: operationNature,
    initial: initial.vatTreatment,
    lines: pricedLines(filled, (l) => l.unitPrice),
  })
  const productOptions = products.map((p) => ({ id: p.id, name: p.name, price: String(p.price) }))

  /** Choisir un produit récurrent du catalogue reprend sa fréquence. */
  function handleLines(update: SetStateAction<LineState[]>) {
    const next = typeof update === "function" ? update(lines) : update
    const picked = next.find((l) => l.productId && lines.find((o) => o.uid === l.uid)?.productId !== l.productId)
    const recurring = products.find((p) => p.id === picked?.productId)?.recurringInterval
    if (recurring) setInterval(recurring)
    setLines(next)
  }

  // Date inchangée : une série du 31 affichée le 28 février revient au 31.
  const wantedDay = template && nextDate === template.nextDate.slice(0, 10) ? template.dayOfMonth : undefined
  const preview = nextDate ? upcomingDates(nextDate, interval, 3, endDate || null, wantedDay) : []
  const texts = [title, ...filled.map((l) => l.label)].filter((t) => t.trim())
  const citesMonth = texts.some((t) => textFor(t, "2027-01-01", "2027-02-01") !== t)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!contactId) return setError("Choisissez un client")
    if (filled.length === 0) return setError("Ajoutez au moins une ligne")
    if (filled.some((l) => parseQuantity(l.quantity) === null)) return setError("Vérifiez les quantités")
    setSaving(true)
    try {
      await saveRecurringInvoice(template?.id ?? null, {
        contactId,
        title: title.trim(),
        interval,
        nextDate,
        endDate: endDate || null,
        paymentDays: paymentDays === "" ? null : Number(paymentDays),
        vatTreatment: vat.override,
        operationNature,
        delivery,
        lines: filled.map((l) => ({
          productId: l.productId || undefined,
          label: l.label.trim(),
          unitPrice: parseFloat(l.unitPrice) || 0,
          quantity: parseQuantity(l.quantity) ?? 1,
          vatRate: l.vatRate ? Number(l.vatRate) : null,
        })),
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
      return
    }
    // Échéance déjà arrivée : le brouillon est préparé tout de suite.
    await prepareRecurringDrafts()
    onClose()
  }

  return (
    <Sheet open onOpenChange={(v) => { if (!v && !saving) onClose() }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{template ? "Modifier la facture récurrente" : "Nouvelle facture récurrente"}</SheetTitle>
          <SheetDescription>
            Un brouillon est préparé à chaque échéance. Rien n&apos;est envoyé au client sans vous.
          </SheetDescription>
        </SheetHeader>
        <form onSubmit={handleSubmit} className="space-y-6 px-4 pb-6">
          <FieldGroup>
            <Field>
              <FieldLabel>Client *</FieldLabel>
              <Select
                value={contactId}
                onValueChange={(v) => {
                  setContactId(v)
                  // L'adresse de livraison et le régime de TVA sont ceux du client précédent.
                  if (v !== contactId) {
                    setDelivery(null)
                    vat.reset()
                  }
                }}
              >
                <SelectTrigger className="w-full" aria-label="Client">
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
            </Field>
            <Field>
              <FieldLabel htmlFor="recurring-title">Objet de la prochaine facture *</FieldLabel>
              <Input
                id="recurring-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex : Maintenance janvier 2027"
                required
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>Fréquence</FieldLabel>
                <Select value={interval} onValueChange={(v) => setInterval(v as RecurringInterval)}>
                  <SelectTrigger className="w-full" aria-label="Fréquence">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {RECURRING_INTERVALS.map((i) => (
                      <SelectItem key={i.value} value={i.value}>
                        {i.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="recurring-days">Délai de paiement (jours)</FieldLabel>
                <Input
                  id="recurring-days"
                  type="number"
                  min="0"
                  max="365"
                  step="1"
                  value={paymentDays}
                  onChange={(e) => setPaymentDays(e.target.value)}
                  placeholder="Sans échéance"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="recurring-next">Prochaine facture le *</FieldLabel>
                <Input
                  id="recurring-next"
                  type="date"
                  value={nextDate}
                  onChange={(e) => setNextDate(e.target.value)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="recurring-end">Jusqu&apos;au (facultatif)</FieldLabel>
                <Input
                  id="recurring-end"
                  type="date"
                  min={nextDate}
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </Field>
            </div>
          </FieldGroup>

          <div className="space-y-3">
            <LineItemsEditor
              lines={lines}
              setLines={handleLines}
              products={productOptions}
              rateOf={vat.taxed ? vat.rateOf : undefined}
              footer={
                <VatTotalsSummary totals={vat.totals} taxed={vat.taxed} />
              }
            />
          </div>

          {preview.length > 0 && (
            <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
              <p className="font-medium">Prochains brouillons</p>
              <ul className="space-y-1">
                {preview.map((day) => (
                  <li key={day} className="flex flex-wrap justify-between gap-x-4">
                    <span className="min-w-0 truncate">{textFor(title, nextDate, day) || "Sans objet"}</span>
                    <span className="shrink-0 text-muted-foreground">{formatDay(day)}</span>
                  </li>
                ))}
              </ul>
              <p className="border-t pt-2 text-xs text-muted-foreground">
                {citesMonth
                  ? "Les mois cités dans l'objet et les lignes avancent à chaque facture. Le reste est repris tel quel."
                  : "Aucun mois cité : les textes sont repris tels quels. Écrivez par exemple « janvier 2027 » pour qu'il avance à chaque facture."}
              </p>
            </div>
          )}

          <Separator />

          <FieldGroup>
            {contactId && (
              <div className="space-y-1.5">
                <VatTreatmentField vat={vat} issuedAt={nextDate} />
                {!vat.override && (
                  <p className="text-xs text-muted-foreground">Le régime habituel du client est revérifié à chaque facture.</p>
                )}
              </div>
            )}
            <Field>
              <FieldLabel>Nature de l&apos;opération</FieldLabel>
              <Select
                value={operationNature || "DEFAULT"}
                onValueChange={(v) => setOperationNature(v === "DEFAULT" ? "" : v)}
              >
                <SelectTrigger className="w-full" aria-label="Nature de l'opération">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DEFAULT">Selon mon activité</SelectItem>
                  {OPERATION_NATURES.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {delivery && (
              <div className="flex items-center justify-between gap-3 text-sm">
                <p className="min-w-0 truncate text-muted-foreground">
                  Livraison : {[delivery.address, `${delivery.postalCode} ${delivery.city}`.trim(), delivery.country].filter(Boolean).join(", ")}
                </p>
                <Button type="button" variant="ghost" size="sm" onClick={() => setDelivery(null)}>
                  <X className="mr-1.5 size-3.5" />
                  Retirer
                </Button>
              </div>
            )}
          </FieldGroup>

          <div className="flex items-center justify-end gap-2">
            {error && (
              <span role="alert" className="mr-auto text-sm text-destructive">
                {error}
              </span>
            )}
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Annuler
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
              {template ? "Enregistrer" : "Créer"}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}
