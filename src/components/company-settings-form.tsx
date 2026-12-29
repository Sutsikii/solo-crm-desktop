import { useState } from "react"
import { CheckCircle2, Loader2 } from "lucide-react"
import { upsertCompanySettings } from "@/app/actions/settings"
import type { CompanySettingsData } from "@/app/actions/settings"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldLabel } from "@/components/ui/field"

type Props = {
  initial: CompanySettingsData
}

export function CompanySettingsForm({ initial }: Props) {
  const [values, setValues] = useState<CompanySettingsData>({ ...initial, legalForm: "Auto-entrepreneur" })
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  function set(field: keyof CompanySettingsData, value: string) {
    setValues((prev) => ({ ...prev, [field]: value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setSaved(false)
    await upsertCompanySettings(values)
    setSaving(false)
    setSaved(true)
    setTimeout(() => setSaved(false), 2500)
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5 max-w-lg">
      <Field>
        <FieldLabel>Nom de l&apos;entreprise</FieldLabel>
        <Input
          value={values.name ?? ""}
          onChange={(e) => set("name", e.target.value)}
          placeholder="Acme SAS"
        />
      </Field>

      <Field>
        <FieldLabel>Forme juridique</FieldLabel>
        <Input value="Auto-entrepreneur" disabled />
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel>Numéro SIRET</FieldLabel>
          <Input
            value={values.siret ?? ""}
            onChange={(e) => set("siret", e.target.value)}
            placeholder="12345678900012"
          />
        </Field>

        <Field>
          <FieldLabel>N° TVA intracommunautaire</FieldLabel>
          <Input
            value={values.vatNumber ?? ""}
            onChange={(e) => set("vatNumber", e.target.value)}
            placeholder="FR12345678900"
          />
        </Field>
      </div>

      <Field>
        <FieldLabel>Adresse (rue)</FieldLabel>
        <Textarea
          value={values.address ?? ""}
          onChange={(e) => set("address", e.target.value)}
          placeholder="12 rue de la Paix"
          rows={2}
        />
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel>Code postal</FieldLabel>
          <Input
            value={values.postalCode ?? ""}
            onChange={(e) => set("postalCode", e.target.value)}
            placeholder="75001"
          />
        </Field>

        <Field>
          <FieldLabel>Ville</FieldLabel>
          <Input
            value={values.city ?? ""}
            onChange={(e) => set("city", e.target.value)}
            placeholder="Paris"
          />
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel>Téléphone</FieldLabel>
          <Input
            value={values.phone ?? ""}
            onChange={(e) => set("phone", e.target.value)}
            placeholder="+33 1 23 45 67 89"
          />
        </Field>

        <Field>
          <FieldLabel>Email</FieldLabel>
          <Input
            type="email"
            value={values.email ?? ""}
            onChange={(e) => set("email", e.target.value)}
            placeholder="contact@acme.fr"
          />
        </Field>
      </div>

      <Field>
        <FieldLabel>Site web</FieldLabel>
        <Input
          value={values.website ?? ""}
          onChange={(e) => set("website", e.target.value)}
          placeholder="https://acme.fr"
        />
      </Field>

      <Field>
        <FieldLabel>Taux d&apos;acompte par défaut (%)</FieldLabel>
        <Input
          type="number"
          min="0"
          max="100"
          step="1"
          value={values.defaultDepositRate ?? ""}
          onChange={(e) =>
            setValues((prev) => ({
              ...prev,
              defaultDepositRate: e.target.value ? parseFloat(e.target.value) : null,
            }))
          }
          placeholder="Ex : 30"
        />
        <p className="text-xs text-muted-foreground mt-1">
          Proposé pour la facture d&apos;acompte quand vous convertissez un devis.
        </p>
      </Field>

      <div className="space-y-1 pt-2">
        <p className="text-sm font-medium text-foreground">Devis</p>
        <p className="text-xs text-muted-foreground mb-3">
          Valeurs reprises sur chaque nouveau devis, modifiables devis par devis.
        </p>
      </div>

      <Field>
        <FieldLabel>Durée de validité (jours)</FieldLabel>
        <Input
          type="number"
          min="1"
          step="1"
          value={values.quoteValidityDays ?? ""}
          onChange={(e) =>
            setValues((prev) => ({
              ...prev,
              quoteValidityDays: e.target.value ? parseInt(e.target.value, 10) : null,
            }))
          }
          placeholder="30"
        />
      </Field>

      <Field>
        <FieldLabel>Conditions de paiement</FieldLabel>
        <Textarea
          rows={2}
          value={values.quotePaymentTerms ?? ""}
          onChange={(e) => set("quotePaymentTerms", e.target.value)}
          placeholder="Paiement à réception de la facture, par virement bancaire."
        />
      </Field>

      <div className="space-y-1 pt-2">
        <p className="text-sm font-medium text-foreground">Coordonnées bancaires (RIB)</p>
        <p className="text-xs text-muted-foreground mb-3">
          Affichées en bas de vos factures pour faciliter le règlement.
        </p>
      </div>

      <Field>
        <FieldLabel>IBAN</FieldLabel>
        <Input
          value={values.iban ?? ""}
          onChange={(e) => set("iban", e.target.value)}
          placeholder="FR76 3000 6000 0112 3456 7890 189"
        />
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel>BIC / SWIFT</FieldLabel>
          <Input
            value={values.bic ?? ""}
            onChange={(e) => set("bic", e.target.value)}
            placeholder="BNPAFRPP"
          />
        </Field>

        <Field>
          <FieldLabel>Nom de la banque</FieldLabel>
          <Input
            value={values.bankName ?? ""}
            onChange={(e) => set("bankName", e.target.value)}
            placeholder="BNP Paribas"
          />
        </Field>
      </div>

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
