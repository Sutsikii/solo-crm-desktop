import { useState } from "react"
import { createQuote, updateQuote } from "@/app/actions/quotes"
import { Button } from "@/components/ui/button"
import { emptyLine, formatCurrency, toLineInputs, toLineStates, withField, withProduct, type LineState } from "@/components/line-items"
import { VatRateSelect } from "@/components/vat-rate-select"
import { VatTotalsSummary, pricedLines, useVat } from "@/components/vat-fields"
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
import type { SerializedQuote, SerializedProduct } from "@/components/contact-quotes"
import { QuotePricingMode, switchPricingMode } from "@/components/quote-pricing-mode"
import { dayKey } from "@/lib/quote-terms"
import { quantityInputProps, lineTotal } from "@/lib/quantity"


export function QuoteSheet({
  open,
  onOpenChange,
  contactId,
  products,
  quote,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  contactId: string
  products: SerializedProduct[]
  quote?: SerializedQuote
}) {
  const [title, setTitle] = useState(quote?.title ?? "")
  const [status, setStatus] = useState<SerializedQuote["status"]>(quote?.status ?? "DRAFT")
  const [issuedAt, setIssuedAt] = useState(
    quote?.issuedAt ? quote.issuedAt.slice(0, 10) : dayKey(new Date())
  )
  const [lines, setLines] = useState<LineState[]>(() => toLineStates(quote?.lines))
  const [perDay, setPerDay] = useState(quote?.dailyRate != null)
  const [dailyRate, setDailyRate] = useState(quote?.dailyRate ?? "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Au TJM, le prix unitaire de chaque ligne est le TJM.
  const priceOf = (l: LineState) => (perDay ? dailyRate : l.unitPrice)

  // Régime proposé pour le client, modifiable ensuite sur la page du devis.
  const vat = useVat({ contactId, issuedAt, saved: quote, lines: pricedLines(lines, priceOf) })

  function handlePerDayChange(next: boolean) {
    const switched = switchPricingMode(next, lines, dailyRate)
    setLines(switched.lines)
    setDailyRate(switched.dailyRate)
    setPerDay(next)
  }

  function handleProductChange(index: number, productId: string) {
    setLines((prev) => withProduct(prev, index, productId, products))
  }

  function handleLineChange(index: number, field: keyof LineState, value: string) {
    setLines((prev) => withField(prev, index, field, value))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    const data = {
      title: title.trim() || undefined,
      status,
      issuedAt: issuedAt || undefined,
      dailyRate: perDay ? parseFloat(dailyRate) || null : null,
      ...vat.input,
      lines: toLineInputs(lines, vat.rateOf, priceOf),
    }
    setError(null)
    try {
      if (quote) {
        await updateQuote(quote.id, contactId, data)
      } else {
        // Validité, mention TVA et conditions de paiement : valeurs par défaut des paramètres.
        await createQuote(contactId, data)
      }
      onOpenChange(false)
    } catch (err) {
      // Devis envoyé : contenu verrouillé (à modifier depuis sa page).
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{quote ? "Modifier le devis" : "Nouveau devis"}</SheetTitle>
        </SheetHeader>
        <form onSubmit={handleSubmit} className="mt-6 space-y-6 px-1">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="quote-title">Objet *</FieldLabel>
              <Input
                id="quote-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex: Prestation développement site web"
                required
              />
            </Field>
            <Field>
              <FieldLabel>Date d’émission</FieldLabel>
              <input
                type="date"
                value={issuedAt}
                onChange={(e) => setIssuedAt(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              />
            </Field>
            <Field>
              <FieldLabel>Statut</FieldLabel>
              <Select value={status} onValueChange={(v) => setStatus(v as SerializedQuote["status"])}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(!quote || quote.status === "DRAFT") && <SelectItem value="DRAFT">Brouillon</SelectItem>}
                  <SelectItem value="SENT">Envoyé</SelectItem>
                  <SelectItem value="ACCEPTED">Accepté</SelectItem>
                  <SelectItem value="REJECTED">Refusé</SelectItem>
                  {quote && <SelectItem value="EXPIRED">Expiré</SelectItem>}
                </SelectContent>
              </Select>
            </Field>
          </FieldGroup>

          <div className="space-y-3">
            <QuotePricingMode
              perDay={perDay}
              dailyRate={dailyRate}
              onPerDayChange={handlePerDayChange}
              onDailyRateChange={setDailyRate}
            />

            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium">Lignes</h3>
              <Button type="button" variant="outline" size="sm" onClick={() => setLines((p) => [...p, emptyLine()])}>
                <Plus className="size-3.5 mr-1.5" />
                Ajouter une ligne
              </Button>
            </div>

            {lines.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-4">
                Aucune ligne. Cliquez sur « Ajouter une ligne ».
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
                  {perDay ? (
                    <Field>
                      <FieldLabel>Montant HT</FieldLabel>
                      <p className="flex h-9 items-center text-sm text-muted-foreground">
                        {formatCurrency(lineTotal(dailyRate, line.quantity))}
                      </p>
                    </Field>
                  ) : (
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
                  )}
                  <Field>
                    <FieldLabel>{perDay ? "Jours" : "Quantité"}</FieldLabel>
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
          </div>

          <Separator />

          {error && <p className="text-sm text-destructive">{error}</p>}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="size-4 mr-2 animate-spin" />}
              {quote ? "Enregistrer" : "Créer le devis"}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}
