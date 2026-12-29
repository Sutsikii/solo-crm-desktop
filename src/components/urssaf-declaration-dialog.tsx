import { useState } from "react"
import { Loader2 } from "lucide-react"
import { deleteUrssafDeclaration, saveUrssafDeclaration } from "@/app/actions/urssaf"
import { formatCurrency } from "@/components/line-items"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { todayInput } from "@/components/mark-paid-dialog"
import { dayKey } from "@/lib/quote-terms"
import { declarableRevenue, type TrackedPeriod } from "@/lib/urssaf-declarations"

/** Note une déclaration faite sur le site de l'Urssaf, ou corrige celle déjà notée. */
export function UrssafDeclarationDialog({
  target,
  onOpenChange,
}: {
  target: TrackedPeriod | null
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {target && (
          <DeclarationForm
            key={`${target.frequency}-${target.year}-${target.period}`}
            target={target}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function DeclarationForm({ target, onDone }: { target: TrackedPeriod; onDone: () => void }) {
  const existing = target.declaration
  // Ancienne période : elle n'a sans doute pas été déclarée aujourd'hui, la date reste à saisir.
  const [date, setDate] = useState(existing?.declaredAt.slice(0, 10) ?? (target.status === "PAST" ? "" : todayInput()))
  const [revenue, setRevenue] = useState(String(existing?.revenue ?? declarableRevenue(target.brut)))
  const [amount, setAmount] = useState(String(existing?.amount ?? Math.max(0, target.urssaf)))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Une période se déclare à partir du lendemain de sa fin.
  const lastMonth = target.frequency === "MONTHLY" ? target.period : target.period * 3
  const firstDay = dayKey(new Date(target.year, lastMonth, 1))

  async function run(action: () => Promise<void>) {
    setSaving(true)
    setError(null)
    try {
      await action()
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    void run(() =>
      saveUrssafDeclaration({
        frequency: target.frequency,
        year: target.year,
        period: target.period,
        declaredAt: date,
        revenue: Number(revenue),
        amount: Number(amount),
      })
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Déclaration URSSAF · {target.shortLabel}</DialogTitle>
        <DialogDescription>
          Notez ici ce que vous avez déclaré sur le site de l’Urssaf. Solo CRM n’envoie rien à votre place.
        </DialogDescription>
      </DialogHeader>
      {target.revenueChanged && existing && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          Le chiffre d’affaires de la période est maintenant de {formatCurrency(target.brut)}, alors que{" "}
          {formatCurrency(existing.revenue)} ont été déclarés. Vérifiez s’il faut corriger votre déclaration à l’Urssaf.
        </p>
      )}
      <Field>
        <FieldLabel htmlFor="urssaf-date">Déclarée le</FieldLabel>
        <Input
          id="urssaf-date"
          type="date"
          required
          value={date}
          min={firstDay}
          max={todayInput()}
          onChange={(e) => setDate(e.target.value)}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="urssaf-revenue">CA déclaré (€)</FieldLabel>
          <Input
            id="urssaf-revenue"
            type="number"
            required
            min={0}
            step={1}
            value={revenue}
            onChange={(e) => setRevenue(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="urssaf-amount">Montant payé (€)</FieldLabel>
          <Input
            id="urssaf-amount"
            type="number"
            required
            min={0}
            step={1}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <DialogFooter className="items-center">
        {existing && (
          <Button
            type="button"
            variant="ghost"
            title="La période redevient non déclarée"
            className="mr-auto text-destructive hover:text-destructive"
            disabled={saving}
            onClick={() => void run(() => deleteUrssafDeclaration(existing.id))}
          >
            Retirer
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onDone} disabled={saving}>
          Annuler
        </Button>
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="size-4 mr-2 animate-spin" />}
          {existing ? "Enregistrer" : "Marquer déclarée"}
        </Button>
      </DialogFooter>
    </form>
  )
}
