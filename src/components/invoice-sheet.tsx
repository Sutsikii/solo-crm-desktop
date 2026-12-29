import { useState } from "react"
import type { PaymentMethod } from "@/lib/enums"
import { PAYMENT_METHODS, UNKNOWN_PAYMENT_METHOD_LABEL } from "@/lib/payment-methods"
import { createInvoice, updateInvoice } from "@/app/actions/invoices"
import { Button } from "@/components/ui/button"
import { emptyLine, formatCurrency, toLineInputs, toLineStates, withField, withProduct, type LineState } from "@/components/line-items"
import { VatRateSelect } from "@/components/vat-rate-select"
import { VatTotalsSummary, VatTreatmentField, pricedLines, useVat } from "@/components/vat-fields"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Separator } from "@/components/ui/separator"
import { Loader2, Plus, X } from "lucide-react"
import type { SerializedInvoice, SerializedInvoiceProduct } from "@/components/contact-invoices"
import { InvoiceLockNotice } from "@/components/invoice-lock"
import { dayKey } from "@/lib/quote-terms"
import { quantityInputProps } from "@/lib/quantity"

type InvoiceType = "STANDARD" | "DEPOSIT" | "BALANCE" | "CREDIT_NOTE"

const typeLabels: Record<InvoiceType, string> = {
  STANDARD: "Facture standard",
  DEPOSIT: "Facture d'acompte",
  BALANCE: "Facture de solde",
  CREDIT_NOTE: "Avoir",
}

const UNKNOWN_METHOD = "UNKNOWN"

export function InvoiceSheet({
  open,
  onOpenChange,
  contactId,
  products,
  invoice,
  quoteId,
  initialLines,
  initialTitle,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  contactId: string
  products: SerializedInvoiceProduct[]
  invoice?: SerializedInvoice
  quoteId?: string
  initialLines?: LineState[]
  initialTitle?: string
}) {
  const [title, setTitle] = useState(invoice?.title ?? initialTitle ?? "")
  const [type, setType] = useState<InvoiceType>(
    (invoice?.type as InvoiceType | undefined) ?? (quoteId ? "DEPOSIT" : "STANDARD")
  )
  const [status, setStatus] = useState<SerializedInvoice["status"]>(invoice?.status ?? "DRAFT")
  const [lines, setLines] = useState<LineState[]>(() =>
    !invoice?.lines.length && initialLines?.length ? initialLines : toLineStates(invoice?.lines)
  )
  const [issuedAt, setIssuedAt] = useState(
    invoice?.issuedAt ? invoice.issuedAt.slice(0, 10) : dayKey(new Date())
  )
  const [paidAt, setPaidAt] = useState(invoice?.paidAt ? invoice.paidAt.slice(0, 10) : "")
  const [paymentMethod, setPaymentMethod] = useState<string>(invoice?.paymentMethod ?? "")
  const [dueDate, setDueDate] = useState(invoice?.dueDate ? invoice.dueDate.slice(0, 10) : "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Facture émise : contenu verrouillé tant qu'on n'a pas choisi « Modifier quand même ».
  const [forceEdit, setForceEdit] = useState(false)
  const savedStatus = invoice?.status ?? "DRAFT"
  const locked = savedStatus !== "DRAFT" && !forceEdit
  const statusLocked = locked && savedStatus === "PAID"

  const vat = useVat({ contactId, issuedAt, saved: invoice, lines: pricedLines(lines, (l) => l.unitPrice) })

  function handleProductChange(index: number, productId: string) {
    setLines((prev) => withProduct(prev, index, productId, products))
  }

  function handleLineChange(index: number, field: keyof LineState, value: string) {
    setLines((prev) => withField(prev, index, field, value))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const data = {
      force: forceEdit,
      title: title.trim() || undefined,
      type,
      status,
      ...vat.input,
      issuedAt: issuedAt || undefined,
      paidAt: paidAt || null,
      paymentMethod: (paymentMethod === UNKNOWN_METHOD ? "" : paymentMethod) as PaymentMethod | "",
      dueDate: dueDate || null,
      quoteId: quoteId ?? null,
      lines: toLineInputs(lines, vat.rateOf),
    }
    try {
      if (invoice) {
        await updateInvoice(invoice.id, contactId, data)
      } else {
        await createInvoice(contactId, data)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
      return
    }
    setSaving(false)
    onOpenChange(false)
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>
            {invoice ? "Modifier la facture" : quoteId ? "Créer une facture depuis le devis" : "Nouvelle facture"}
          </SheetTitle>
        </SheetHeader>
        <form onSubmit={handleSubmit} className="mt-6 space-y-6 px-1">
          <InvoiceLockNotice
            status={savedStatus}
            unlocked={forceEdit}
            onUnlock={() => setForceEdit(true)}
            onRelock={() => onOpenChange(false)}
          />
          <FieldGroup>
            <fieldset disabled={locked} className="contents">
            <Field>
              <FieldLabel htmlFor="invoice-title">Objet *</FieldLabel>
              <Input
                id="invoice-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex: Prestation développement site web"
                required
              />
            </Field>
            <VatTreatmentField vat={vat} issuedAt={issuedAt} />
            <Field>
              <FieldLabel>Type</FieldLabel>
              <Select value={type} onValueChange={(v) => setType(v as InvoiceType)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="STANDARD">{typeLabels.STANDARD}</SelectItem>
                  <SelectItem value="DEPOSIT">{typeLabels.DEPOSIT}</SelectItem>
                  <SelectItem value="BALANCE">{typeLabels.BALANCE}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            </fieldset>
            <Field>
              <FieldLabel>Statut</FieldLabel>
              <Select
                value={status}
                onValueChange={(v) => {
                  setStatus(v as SerializedInvoice["status"])
                  // La date de paiement va avec le statut « Payée ».
                  setPaidAt((d) => (v === "PAID" ? d || dayKey(new Date()) : ""))
                }}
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
          </FieldGroup>

          <fieldset disabled={locked} className="min-w-0 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium">Lignes</h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLines((p) => [...p, emptyLine()])}
              >
                <Plus className="size-3.5 mr-1.5" />
                Ajouter une ligne
              </Button>
            </div>

            {lines.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-4">
                Aucune ligne. Cliquez sur &quot;Ajouter une ligne&quot;.
              </p>
            )}

            {lines.map((line, i) => (
              <div key={line.uid} className="rounded-lg border p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">Ligne {i + 1}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6 text-muted-foreground hover:text-destructive"
                    onClick={() => setLines((p) => p.filter((_, j) => j !== i))}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>

                {products.length > 0 && (
                  <Field>
                    <FieldLabel>Produit du catalogue</FieldLabel>
                    <Select
                      value={line.productId || "__none__"}
                      onValueChange={(v) => handleProductChange(i, v === "__none__" ? "" : v)}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Sélectionner un produit..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">— Aucun —</SelectItem>
                        {products.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name} ({formatCurrency(parseFloat(p.price))})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}

                <Field>
                  <FieldLabel>Libellé *</FieldLabel>
                  <Input
                    value={line.label}
                    onChange={(e) => handleLineChange(i, "label", e.target.value)}
                    placeholder="Description de la prestation"
                    required
                  />
                </Field>

                <div className="grid grid-cols-2 gap-3">
                  <Field>
                    <FieldLabel>Prix unitaire HT (€)</FieldLabel>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.unitPrice}
                      onChange={(e) => handleLineChange(i, "unitPrice", e.target.value)}
                      placeholder="0.00"
                      required
                    />
                  </Field>
                  <Field>
                    <FieldLabel>Quantité</FieldLabel>
                    <Input
                      {...quantityInputProps}
                      value={line.quantity}
                      onChange={(e) => handleLineChange(i, "quantity", e.target.value)}
                      placeholder="1"
                      required
                    />
                  </Field>
                </div>
                {vat.taxed && (
                  <VatRateSelect value={vat.rateOf(line) ?? 0} onChange={(v) => handleLineChange(i, "vatRate", v)} />
                )}
              </div>
            ))}

            {lines.length > 0 && (
              <div className="flex justify-end pt-1">
                <VatTotalsSummary totals={vat.totals} taxed={vat.taxed} />
              </div>
            )}
          </fieldset>

          <Separator />

          <div className="space-y-3">
            <h3 className="text-sm font-medium">Dates</h3>
            <fieldset disabled={locked} className="grid min-w-0 grid-cols-2 gap-3">
              <Field>
                <FieldLabel>Date d’émission</FieldLabel>
                <input
                  type="date"
                  value={issuedAt}
                  onChange={(e) => setIssuedAt(e.target.value)}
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
            </fieldset>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel>Date de paiement reçu</FieldLabel>
                <input
                  type="date"
                  value={paidAt}
                  onChange={(e) => {
                    setPaidAt(e.target.value)
                    if (e.target.value) setStatus("PAID")
                  }}
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50"
                />
              </Field>
              <Field>
                <FieldLabel>Mode de règlement</FieldLabel>
                <Select
                  value={paymentMethod || UNKNOWN_METHOD}
                  onValueChange={setPaymentMethod}
                  disabled={!paidAt && status !== "PAID"}
                >
                  <SelectTrigger className="w-full" aria-label="Mode de règlement">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_METHODS.map((m) => (
                      <SelectItem key={m.value} value={m.value}>
                        {m.label}
                      </SelectItem>
                    ))}
                    <SelectItem value={UNKNOWN_METHOD}>{UNKNOWN_PAYMENT_METHOD_LABEL}</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </div>

          <Separator />

          <div className="flex items-center justify-end gap-2">
            {error && <span className="mr-auto text-xs text-destructive">{error}</span>}
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="size-4 mr-2 animate-spin" />}
              {invoice ? "Enregistrer" : "Créer la facture"}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}
