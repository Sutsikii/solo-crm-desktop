import { useState } from "react"
import { CheckCircle2, Loader2 } from "lucide-react"
import { upsertFiscalSettings } from "@/app/actions/fiscal"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  REGIME_START_YEAR,
  cfpRate,
  currentCotisationRate,
  formatRate,
  ratesOfYear,
  vlRate,
} from "@/lib/urssaf-rates"

type Frequency = "MONTHLY" | "QUARTERLY"

type Props = {
  initial: {
    declarationFrequency: Frequency
    activityType: string
    versementLiberatoire: boolean
    artisan: boolean
  }
}

const ACTIVITIES = [
  { value: "SERVICES", label: "Prestation de services BIC" },
  { value: "SALES", label: "Vente de marchandises BIC" },
  { value: "LIBERAL", label: "Profession libérale BNC (hors Cipav)" },
  { value: "LIBERAL_CIPAV", label: "Profession libérale réglementée (Cipav)" },
]

export function FiscalSettingsForm({ initial }: Props) {
  const [values, setValues] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  function set<K extends keyof typeof values>(field: K, value: (typeof values)[K]) {
    setValues((prev) => ({ ...prev, [field]: value }))
  }

  const thisYear = new Date().getFullYear()
  const [showHistory, setShowHistory] = useState(false)
  // Taux depuis la création du régime (2009) : chaque encaissement est calculé
  // au taux en vigueur à sa date, dans le suivi fiscal comme dans le calendrier.
  const history = Array.from({ length: thisYear - REGIME_START_YEAR + 1 }, (_, i) => thisYear - i).map((y) => ({
    year: y,
    rates: ratesOfYear(values.activityType, y)
      .map((r) => formatRate(r.rate))
      .join(" puis "),
  }))
  const cfp = cfpRate(values)
  const vl = vlRate({ ...values, versementLiberatoire: true })

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setSaved(false)
    await upsertFiscalSettings({
      declarationFrequency: values.declarationFrequency,
      // Conservé pour information : les calculs suivent le barème par date.
      cotisationRate: currentCotisationRate(values.activityType),
      activityType: values.activityType,
      versementLiberatoire: values.versementLiberatoire,
      artisan: values.artisan,
    })
    setSaving(false)
    setSaved(true)
    setTimeout(() => setSaved(false), 2500)
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5 max-w-lg">
      <Field>
        <FieldLabel>Type d’activité</FieldLabel>
        <Select
          value={values.activityType}
          onValueChange={(v) => set("activityType", v)}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ACTIVITIES.map((a) => (
              <SelectItem key={a.value} value={a.value}>
                {a.label} ({formatRate(currentCotisationRate(a.value))})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel>Taux de cotisations URSSAF</FieldLabel>
          <p className="h-9 flex items-center text-sm font-medium tabular-nums">
            {formatRate(currentCotisationRate(values.activityType))} en {thisYear}
          </p>
          <FieldDescription>
            Appliqué automatiquement selon la date d’encaissement.{" "}
            <button type="button" className="underline" onClick={() => setShowHistory((v) => !v)}>
              {showHistory ? "Masquer l’historique" : "Voir l’historique depuis 2009"}
            </button>
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel>Fréquence de déclaration</FieldLabel>
          <Select
            value={values.declarationFrequency}
            onValueChange={(v) => set("declarationFrequency", v as Frequency)}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="MONTHLY">Mensuelle</SelectItem>
              <SelectItem value="QUARTERLY">Trimestrielle</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>

      {showHistory && (
        <div className="rounded-lg border p-3 text-xs">
          <p className="mb-2 text-muted-foreground">
            Taux de cotisations par année (hors CFP et versement libératoire). Le régime micro-social existe depuis
            le 1er janvier 2009 : avant, il n’y a pas de taux forfaitaire.
          </p>
          <div className="grid grid-cols-2 gap-x-6 gap-y-0.5 tabular-nums sm:grid-cols-3">
            {history.map((h) => (
              <div key={h.year} className="flex justify-between gap-3">
                <span className="text-muted-foreground">{h.year}</span>
                <span>{h.rates}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {values.activityType === "SERVICES" && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            checked={values.artisan}
            onChange={(e) => set("artisan", e.target.checked)}
          />
          <span>
            Activité artisanale (inscrite au registre des métiers)
            <span className="block text-xs text-muted-foreground">
              Change la contribution à la formation professionnelle : 0,3 % au lieu de 0,1 % pour un commerçant.
            </span>
          </span>
        </label>
      )}

      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-primary"
          checked={values.versementLiberatoire}
          onChange={(e) => set("versementLiberatoire", e.target.checked)}
        />
        <span>
          J’ai opté pour le versement libératoire de l’impôt sur le revenu ({formatRate(vl)})
          <span className="block text-xs text-muted-foreground">
            L’impôt est alors payé à l’Urssaf avec les cotisations. La CFP ({formatRate(cfp)}) est toujours comptée.
          </span>
        </span>
      </label>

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
