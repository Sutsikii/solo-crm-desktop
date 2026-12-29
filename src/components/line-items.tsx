// Lignes d'un devis ou d'une facture : état partagé par les panneaux de
// création et les éditeurs, et éditeur de lignes des pages d'édition.
import type { Dispatch, ReactNode, SetStateAction } from "react"
import { Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { VatRateSelect } from "@/components/vat-rate-select"
import { formatQuantity, lineTotal, parseQuantity, quantityInputProps } from "@/lib/quantity"

export type LineState = { uid: string; productId: string; label: string; unitPrice: string; quantity: string; /** Taux de TVA en % ; "" = taux par défaut. */ vatRate: string }

/** Produit du catalogue proposé dans les lignes (prix HT en texte). */
export type LineProduct = { id: string; name: string; price: string }

export function emptyLine(): LineState {
  return { uid: crypto.randomUUID(), productId: "", label: "", unitPrice: "", quantity: "1", vatRate: "" }
}

type SavedLine = { productId: string | null; label: string; unitPrice: string; quantity: number; vatRate?: number | null }

/** Lignes enregistrées → état du formulaire (une ligne vide s'il n'y en a pas). */
export function toLineStates(lines: SavedLine[] | undefined): LineState[] {
  if (!lines?.length) return [emptyLine()]
  return lines.map((l) => ({
    uid: crypto.randomUUID(),
    productId: l.productId ?? "",
    label: l.label,
    unitPrice: l.unitPrice,
    quantity: formatQuantity(l.quantity),
    vatRate: l.vatRate != null ? String(l.vatRate) : "",
  }))
}

/** État du formulaire → lignes à enregistrer, celles sans libellé écartées. */
export function toLineInputs(
  lines: LineState[],
  rateOf: (l: LineState) => number | null,
  priceOf: (l: LineState) => string = (l) => l.unitPrice
) {
  return lines
    .filter((l) => l.label.trim())
    .map((l) => ({
      productId: l.productId || undefined,
      label: l.label.trim(),
      unitPrice: parseFloat(priceOf(l)) || 0,
      quantity: parseQuantity(l.quantity) ?? 1,
      vatRate: rateOf(l),
    }))
}

const eur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })

export function formatCurrency(amount: number) {
  return eur.format(amount)
}

/** Choix d'un produit sur une ligne : reprend son nom et son prix. */
export function withProduct(lines: LineState[], index: number, productId: string, products: LineProduct[]): LineState[] {
  const product = products.find((p) => p.id === productId)
  return lines.map((l, i) =>
    i === index ? { ...l, productId, label: product?.name ?? l.label, unitPrice: product?.price ?? l.unitPrice } : l
  )
}

export function withField(lines: LineState[], index: number, field: keyof LineState, value: string): LineState[] {
  return lines.map((l, i) => (i === index ? { ...l, [field]: value } : l))
}

/**
 * Éditeur de lignes des pages d'édition (devis et facture). Avec `dailyRate`,
 * les quantités sont des jours facturés au TJM (devis au forfait jour). Avec
 * `rateOf`, chaque ligne a son taux de TVA.
 */
export function LineItemsEditor({
  lines,
  setLines,
  products,
  dailyRate,
  rateOf,
  footer,
}: {
  lines: LineState[]
  setLines: Dispatch<SetStateAction<LineState[]>>
  products: LineProduct[]
  dailyRate?: string
  rateOf?: (l: LineState) => number | null
  footer: ReactNode
}) {
  const perDay = dailyRate !== undefined
  const update = (i: number, field: keyof LineState, value: string) => setLines((p) => withField(p, i, field, value))

  return (
    <>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">Lignes</h3>
        <Button type="button" variant="outline" size="sm" onClick={() => setLines((p) => [...p, emptyLine()])}>
          <Plus className="size-3.5 mr-1.5" />
          Ajouter
        </Button>
      </div>

      {lines.length === 0 && <p className="text-sm text-muted-foreground text-center py-4">Aucune ligne.</p>}

      {lines.map((line, i) => (
        <div key={line.uid} className="rounded-lg border p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Ligne {i + 1}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-6 text-muted-foreground hover:text-destructive"
              aria-label={`Supprimer la ligne ${i + 1}`}
              onClick={() => setLines((p) => p.filter((_, j) => j !== i))}
            >
              <X className="size-3" />
            </Button>
          </div>

          {products.length > 0 && (
            <Select
              value={line.productId || "__none__"}
              onValueChange={(v) => setLines((p) => withProduct(p, i, v === "__none__" ? "" : v, products))}
            >
              <SelectTrigger className="w-full h-8 text-xs" aria-label="Produit du catalogue">
                <SelectValue placeholder="Produit du catalogue…" />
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
          )}

          <Input
            value={line.label}
            onChange={(e) => update(i, "label", e.target.value)}
            placeholder="Libellé *"
            aria-label="Libellé"
            className="h-8 text-sm"
          />

          {perDay ? (
            <div className="grid grid-cols-2 items-center gap-2">
              <div className="relative">
                <Input
                  {...quantityInputProps}
                  value={line.quantity}
                  onChange={(e) => update(i, "quantity", e.target.value)}
                  placeholder="Jours"
                  aria-label="Nombre de jours"
                  className="h-8 pr-12 text-sm"
                />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
                  jours
                </span>
              </div>
              <span className="num text-right text-sm text-muted-foreground">
                {formatCurrency(lineTotal(dailyRate, line.quantity))}
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="number"
                min="0"
                step="0.01"
                value={line.unitPrice}
                onChange={(e) => update(i, "unitPrice", e.target.value)}
                placeholder="Prix HT (€)"
                aria-label="Prix unitaire HT"
                className="h-8 text-sm"
              />
              <Input
                {...quantityInputProps}
                value={line.quantity}
                onChange={(e) => update(i, "quantity", e.target.value)}
                placeholder="Qté"
                aria-label="Quantité"
                className="h-8 text-sm"
              />
            </div>
          )}

          {rateOf && (
            <VatRateSelect
              className="h-8 w-full text-xs"
              value={rateOf(line) ?? 0}
              onChange={(v) => update(i, "vatRate", v)}
            />
          )}
        </div>
      ))}

      {lines.length > 0 && <div className="flex justify-end pt-1">{footer}</div>}
    </>
  )
}
