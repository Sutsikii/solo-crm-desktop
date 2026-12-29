import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Field, FieldLabel } from "@/components/ui/field"

/**
 * Choix de la tarification d'un devis : au forfait (prix et quantité par ligne)
 * ou au TJM (un tarif journalier, chaque ligne exprimée en jours).
 */
export function QuotePricingMode({
  perDay,
  dailyRate,
  onPerDayChange,
  onDailyRateChange,
}: {
  perDay: boolean
  dailyRate: string
  onPerDayChange: (perDay: boolean) => void
  onDailyRateChange: (value: string) => void
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <Field>
        <FieldLabel>Tarification</FieldLabel>
        <Select
          value={perDay ? "day" : "fixed"}
          onValueChange={(v) => onPerDayChange(v === "day")}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fixed">Au forfait</SelectItem>
            <SelectItem value="day">Au jour (TJM)</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {perDay && (
        <Field>
          <FieldLabel>TJM HT (€)</FieldLabel>
          <Input
            type="number"
            min="0"
            step="0.01"
            value={dailyRate}
            onChange={(e) => onDailyRateChange(e.target.value)}
            placeholder="500"
          />
        </Field>
      )}
    </div>
  )
}

/** Passe d'un mode à l'autre en gardant des prix cohérents sur les lignes. */
export function switchPricingMode<L extends { unitPrice: string }>(
  toPerDay: boolean,
  lines: L[],
  dailyRate: string
): { lines: L[]; dailyRate: string } {
  if (toPerDay) {
    // Propose le prix commun des lignes comme TJM s'il est unique.
    const prices = new Set(lines.map((l) => l.unitPrice).filter(Boolean))
    return { lines, dailyRate: dailyRate || (prices.size === 1 ? [...prices][0] : "") }
  }
  // Retour au forfait : chaque ligne garde le TJM comme prix unitaire.
  return { lines: lines.map((l) => ({ ...l, unitPrice: dailyRate || l.unitPrice })), dailyRate: "" }
}
