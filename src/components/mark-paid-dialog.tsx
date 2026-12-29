import { useState } from "react"
import { Loader2 } from "lucide-react"
import { markInvoicePaid, updateInvoicePayment } from "@/app/actions/invoices"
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { PaymentMethod } from "@/lib/enums"
import { dayKey } from "@/lib/quote-terms"
import {
  PAYMENT_METHODS,
  UNKNOWN_PAYMENT_METHOD_LABEL,
  lastPaymentMethod,
  rememberPaymentMethod,
} from "@/lib/payment-methods"

const UNKNOWN = "UNKNOWN"

export type PaymentTarget = {
  id: string
  number: string
  type?: string
  /** Renseignés pour corriger un encaissement déjà saisi. */
  paidAt?: string | null
  paymentMethod?: string | null
}

/** Date du jour locale, au format d'un <input type="date">. */
export function todayInput() {
  return dayKey(new Date())
}

/**
 * Saisie d'un encaissement pour le livre des recettes : date et mode de règlement.
 * Sans `paidAt`, marque la facture payée ; avec, corrige l'encaissement existant.
 */
export function MarkPaidDialog({
  target,
  onOpenChange,
}: {
  target: PaymentTarget | null
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {target && <PaymentForm key={target.id} target={target} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function PaymentForm({ target, onDone }: { target: PaymentTarget; onDone: () => void }) {
  const editing = !!target.paidAt
  const isCreditNote = target.type === "CREDIT_NOTE"
  const [date, setDate] = useState(target.paidAt ? target.paidAt.slice(0, 10) : todayInput())
  const [method, setMethod] = useState<string>(
    editing ? (target.paymentMethod ?? UNKNOWN) : lastPaymentMethod()
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!date) return
    setSaving(true)
    setError(null)
    const paymentMethod = method === UNKNOWN ? "" : (method as PaymentMethod)
    try {
      if (editing) await updateInvoicePayment(target.id, { paidAt: date, paymentMethod })
      else await markInvoicePaid(target.id, { paidAt: date, paymentMethod })
      if (paymentMethod) rememberPaymentMethod(paymentMethod)
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>
          {isCreditNote ? "Remboursement de l'avoir" : editing ? "Encaissement" : "Marquer payée"}{" "}
          <span className="font-mono text-base">{target.number}</span>
        </DialogTitle>
        <DialogDescription>
          {isCreditNote
            ? "Date et mode du remboursement : il figurera en négatif au livre des recettes."
            : "Date et mode de règlement, reportés au livre des recettes."}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="payment-date">{isCreditNote ? "Date du remboursement" : "Date d'encaissement"}</FieldLabel>
          <input
            id="payment-date"
            type="date"
            required
            value={date}
            max={todayInput()}
            onChange={(e) => setDate(e.target.value)}
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
          />
        </Field>
        <Field>
          <FieldLabel>Mode de règlement</FieldLabel>
          <Select value={method} onValueChange={setMethod}>
            <SelectTrigger className="w-full" aria-label="Mode de règlement">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAYMENT_METHODS.map((m) => (
                <SelectItem key={m.value} value={m.value}>
                  {m.label}
                </SelectItem>
              ))}
              {editing && <SelectItem value={UNKNOWN}>{UNKNOWN_PAYMENT_METHOD_LABEL}</SelectItem>}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <DialogFooter className="items-center">
        {error && <span className="mr-auto text-xs text-destructive">{error}</span>}
        <Button type="button" variant="outline" onClick={onDone} disabled={saving}>
          Annuler
        </Button>
        <Button type="submit" disabled={saving || !date}>
          {saving && <Loader2 className="size-4 mr-2 animate-spin" />}
          Enregistrer
        </Button>
      </DialogFooter>
    </form>
  )
}
