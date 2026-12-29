import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { VAT_RATES, formatRate } from "@/lib/vat"

/** Taux de TVA d'une ligne (documents avec TVA française). */
export function VatRateSelect({ value, onChange, className }: { value: number; onChange: (v: string) => void; className?: string }) {
  return (
    <Select value={String(value)} onValueChange={onChange}>
      <SelectTrigger className={className ?? "w-full"} aria-label="Taux de TVA">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {VAT_RATES.map((r) => (
          <SelectItem key={r} value={String(r)}>
            TVA {formatRate(r)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
