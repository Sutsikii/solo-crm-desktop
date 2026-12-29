// TVA de l'entreprise (Paramètres > Fiscalité) : franchise en base par défaut,
// ou TVA facturée à partir d'une date.
import { useState } from "react"
import { CheckCircle2, Loader2 } from "lucide-react"
import { upsertCompanySettings } from "@/app/actions/settings"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { DEFAULT_VAT_RATE, VAT_RATES, formatRate } from "@/lib/vat"
import { dayKey } from "@/lib/quote-terms"

type Props = {
  initial: { vatSince: string | null; defaultVatRate: number | null; vatOnDebits: boolean; vatNumber: string }
}

export function VatSettingsForm({ initial }: Props) {
  const [enabled, setEnabled] = useState(Boolean(initial.vatSince))
  const [since, setSince] = useState(initial.vatSince?.slice(0, 10) || dayKey(new Date()))
  const [rate, setRate] = useState(String(initial.defaultVatRate ?? DEFAULT_VAT_RATE))
  const [onDebits, setOnDebits] = useState(initial.vatOnDebits)
  const [vatNumber, setVatNumber] = useState(initial.vatNumber)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setSaved(false)
    setError(null)
    try {
      await upsertCompanySettings({
        vatSince: enabled ? since : null,
        defaultVatRate: Number(rate),
        vatOnDebits: enabled && onDebits,
        vatNumber,
      })
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5 max-w-lg">
      <Field>
        <FieldLabel>Régime</FieldLabel>
        <Select value={enabled ? "VAT" : "FRANCHISE"} onValueChange={(v) => setEnabled(v === "VAT")}>
          <SelectTrigger className="w-full" aria-label="Régime de TVA de l'entreprise">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="FRANCHISE">Franchise en base (pas de TVA)</SelectItem>
            <SelectItem value="VAT">Je facture la TVA</SelectItem>
          </SelectContent>
        </Select>
        <FieldDescription>
          {enabled
            ? "Les devis et factures datés d'avant ce jour restent en franchise."
            : "À changer seulement si vous dépassez le seuil de TVA ou si vous avez choisi d'y renoncer."}
        </FieldDescription>
      </Field>

      {enabled && (
        <>
          <div className="grid grid-cols-2 gap-4">
            <Field>
              <FieldLabel htmlFor="vat-since">TVA facturée depuis le</FieldLabel>
              <Input id="vat-since" type="date" required value={since} onChange={(e) => setSince(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel>Taux par défaut</FieldLabel>
              <Select value={rate} onValueChange={setRate}>
                <SelectTrigger className="w-full" aria-label="Taux par défaut">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VAT_RATES.map((r) => (
                    <SelectItem key={r} value={String(r)}>
                      {formatRate(r)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm select-none">
            <input
              type="checkbox"
              checked={onDebits}
              onChange={(e) => setOnDebits(e.target.checked)}
              className="mt-0.5 size-4 rounded border-input accent-primary"
            />
            <span>
              J&apos;ai opté pour la TVA sur les débits
              <span className="block text-xs text-muted-foreground">
                Services seulement : la TVA est due à la facturation, et non à l&apos;encaissement. La mention est ajoutée aux factures.
              </span>
            </span>
          </label>
        </>
      )}

      <Field>
        <FieldLabel htmlFor="vat-number">N° de TVA intracommunautaire</FieldLabel>
        <Input
          id="vat-number"
          value={vatNumber}
          onChange={(e) => setVatNumber(e.target.value)}
          placeholder="FR12345678900"
          required={enabled}
        />
        <FieldDescription>
          Nécessaire aussi en franchise pour facturer un service à un professionnel de l&apos;UE. À demander à votre service des
          impôts des entreprises.
        </FieldDescription>
      </Field>

      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={saving}>
        {saving ? (
          <Loader2 className="size-3.5 mr-1.5 animate-spin" />
        ) : saved ? (
          <CheckCircle2 className="size-3.5 mr-1.5 text-green-500" />
        ) : null}
        {saving ? "Enregistrement…" : saved ? "Enregistré" : "Enregistrer"}
      </Button>
    </form>
  )
}
