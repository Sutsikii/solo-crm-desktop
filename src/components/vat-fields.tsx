// TVA d'un devis ou d'une facture : état partagé par les éditeurs et les
// panneaux de création, choix du régime et totaux.
import { useEffect, useState } from "react"
import { suggestVat, type VatSuggestion } from "@/app/actions/vat"
import { formatCurrency, type LineState } from "@/components/line-items"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { logError } from "@/lib/log"
import {
  DEFAULT_VAT_RATE,
  VAT_TREATMENTS,
  formatRate,
  vatMentionText,
  vatTotals,
  vatTreatmentLabel,
  vatTreatmentOf,
  type VatTotals,
  type VatTreatment,
} from "@/lib/vat"

type SavedVat = { vatTreatment?: string | null; vatMention?: boolean }

/**
 * Régime de TVA en cours de saisie. Un nouveau document suit le régime proposé
 * pour le client ; un document enregistré garde le sien tant qu'on n'y touche pas.
 */
export function useVat({
  contactId,
  issuedAt,
  nature,
  saved,
  initial = null,
  lines,
}: {
  contactId: string
  issuedAt: string
  /** GOODS, SERVICES, MIXED ou "" (selon l'activité). */
  nature?: string
  /** Document enregistré ; absent à la création. */
  saved?: SavedVat
  /** Régime déjà choisi à la main sur un modèle de facture récurrente. */
  initial?: VatTreatment | null
  /** Lignes, avec le prix réellement facturé. */
  lines: { unitPrice: string; quantity: string; vatRate: string }[]
}) {
  const [chosen, setChosen] = useState<VatTreatment | null>(initial)
  const [suggestion, setSuggestion] = useState<VatSuggestion | null>(null)

  useEffect(() => {
    if (!contactId || !issuedAt) return
    let stale = false
    suggestVat(contactId, nature ?? "", issuedAt)
      .then((s) => !stale && setSuggestion(s))
      .catch((e) => logError("suggest_vat", e))
    return () => {
      stale = true
    }
  }, [contactId, nature, issuedAt])

  const treatment = chosen ?? (saved ? vatTreatmentOf(saved) : (suggestion?.treatment ?? null))
  const taxed = treatment === "DOMESTIC"
  const defaultRate = suggestion?.defaultRate ?? DEFAULT_VAT_RATE
  const rateOf = (l: { vatRate: string }) => (taxed ? (l.vatRate ? Number(l.vatRate) : defaultRate) : null)

  return {
    treatment,
    /** Choix fait à la main qui s'écarte du régime habituel, sinon null. */
    override: chosen !== suggestion?.treatment ? chosen : null,
    taxed,
    suggestion,
    defaultRate,
    /** Taux d'une ligne ; null hors TVA française. */
    rateOf,
    totals: vatTotals(lines.map((l) => ({ ...l, vatRate: rateOf(l) }))),
    choose: setChosen,
    /** Revient au régime enregistré. */
    reset: () => setChosen(null),
    /** Champ envoyé à l'enregistrement ; absent = inchangé, ou proposé à la création. */
    input: { vatTreatment: chosen ?? saved?.vatTreatment ?? undefined },
  }
}

export type VatState = ReturnType<typeof useVat>

export function VatTreatmentField({ vat, issuedAt }: { vat: VatState; issuedAt: string }) {
  const { treatment, suggestion } = vat
  const mention = vatMentionText(treatment, issuedAt, { business: suggestion?.business })
  const usual = suggestion && suggestion.treatment !== treatment ? suggestion.treatment : null
  return (
    <Field>
      <FieldLabel>TVA</FieldLabel>
      <Select value={treatment ?? ""} onValueChange={(v) => vat.choose(v as VatTreatment)}>
        <SelectTrigger className="w-full" aria-label="Régime de TVA">
          <SelectValue placeholder="Aucune mention" />
        </SelectTrigger>
        <SelectContent>
          {VAT_TREATMENTS.map((t) => (
            <SelectItem key={t.value} value={t.value}>
              {t.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {mention && <p className="text-xs text-muted-foreground">{mention}</p>}
      {usual && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
          <span>Régime habituel pour ce client : {vatTreatmentLabel(usual)}.</span>
          <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => vat.choose(usual)}>
            Appliquer
          </Button>
        </div>
      )}
      {suggestion && suggestion.notes.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {suggestion.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </Field>
  )
}

/** Total HT seul, ou HT, TVA par taux et TTC quand la TVA est facturée. */
export function VatTotalsSummary({ totals, taxed }: { totals: VatTotals; taxed: boolean }) {
  if (!taxed) {
    return (
      <p className="text-sm text-muted-foreground">
        Total HT : <span className="font-semibold text-foreground">{formatCurrency(totals.ht)}</span>
      </p>
    )
  }
  const rows: [string, number][] = [
    ["Total HT", totals.ht],
    ...totals.parts.map((p): [string, number] => [`TVA ${formatRate(p.rate)}`, p.vat]),
  ]
  return (
    <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-right text-sm text-muted-foreground">
      {rows.map(([label, amount]) => (
        <div key={label} className="contents">
          <dt>{label}</dt>
          <dd className="num">{formatCurrency(amount)}</dd>
        </div>
      ))}
      <dt className="font-medium text-foreground">Total TTC</dt>
      <dd className="num font-semibold text-foreground">{formatCurrency(totals.ttc)}</dd>
    </dl>
  )
}

/** Lignes telles que facturées : prix effectif (TJM ou prix saisi). */
export function pricedLines(lines: LineState[], priceOf: (l: LineState) => string) {
  return lines.map((l) => ({ unitPrice: priceOf(l), quantity: l.quantity, vatRate: l.vatRate }))
}
