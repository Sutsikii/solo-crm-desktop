import { useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowRight, Copy, Loader2 } from "lucide-react"
import { duplicateInvoice } from "@/app/actions/invoices"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  addMonths,
  detectPeriod,
  formatPeriod,
  MONTH_NAMES,
  planInvoiceDuplicate,
  type Period,
} from "@/lib/invoice-duplicate"

export type DuplicableInvoice = {
  id: string
  number: string
  title: string | null
  issuedAt: string
  dueDate: string | null
  lines: { label: string }[]
}

function formatDate(d: Date) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "short" }).format(d)
}

const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1)

function sourcePeriod(invoice: DuplicableInvoice): Period {
  return detectPeriod([invoice.title, ...invoice.lines.map((l) => l.label)], new Date(invoice.issuedAt))
}

/** Bouton « Dupliquer » + boîte de dialogue : copie de la facture pour le mois choisi. */
export function DuplicateInvoiceButton({
  invoice,
  contactId,
  compact = false,
}: {
  invoice: DuplicableInvoice
  contactId: string
  compact?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<Period>(() => addMonths(sourcePeriod(invoice), 1))
  const [yearInput, setYearInput] = useState(String(target.year))
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function handleOpen() {
    const next = addMonths(sourcePeriod(invoice), 1)
    setTarget(next)
    setYearInput(String(next.year))
    setError(null)
    setOpen(true)
  }

  const yearValid = /^\d{4}$/.test(yearInput)
  const plan = planInvoiceDuplicate(
    {
      title: invoice.title,
      issuedAt: new Date(invoice.issuedAt),
      dueDate: invoice.dueDate ? new Date(invoice.dueDate) : null,
      lines: invoice.lines,
    },
    target,
    new Date()
  )
  const changes = [
    ...(invoice.title ? [{ before: invoice.title, after: plan.title ?? "" }] : []),
    ...invoice.lines.map((l, i) => ({ before: l.label, after: plan.labels[i] })),
  ]
  const unchanged = changes.every((c) => c.before === c.after)

  async function handleConfirm() {
    setCreating(true)
    setError(null)
    try {
      const created = await duplicateInvoice(invoice.id, target)
      setOpen(false)
      router.push(`/dashboard/contacts/${contactId}/invoices/${created.id}?copie=${encodeURIComponent(invoice.number)}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de la duplication")
      setCreating(false)
    }
  }

  return (
    <>
      {compact ? (
        <Button variant="ghost" size="icon" className="size-8" title="Dupliquer pour un autre mois" onClick={handleOpen}>
          <Copy className="size-3.5" />
        </Button>
      ) : (
        <Button size="sm" variant="outline" onClick={handleOpen}>
          <Copy className="size-3.5 mr-1.5" />
          Dupliquer
        </Button>
      )}

      <Dialog open={open} onOpenChange={(v) => { if (!creating) setOpen(v) }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Dupliquer la facture {invoice.number}</DialogTitle>
            <DialogDescription>
              Nouveau brouillon pour le même client, avec les mêmes lignes et montants. Période
              d’origine détectée : {formatPeriod(plan.from)}.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <Field>
              <FieldLabel>Mois facturé</FieldLabel>
              <Select
                value={String(target.month)}
                onValueChange={(v) => setTarget((t) => ({ ...t, month: parseInt(v, 10) }))}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MONTH_NAMES.map((name, i) => (
                    <SelectItem key={name} value={String(i + 1)}>
                      {capitalize(name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>Année</FieldLabel>
              <Input
                inputMode="numeric"
                value={yearInput}
                onChange={(e) => {
                  setYearInput(e.target.value)
                  if (/^\d{4}$/.test(e.target.value)) {
                    setTarget((t) => ({ ...t, year: parseInt(e.target.value, 10) }))
                  }
                }}
              />
            </Field>
          </div>

          <div className="rounded-lg border bg-muted/40 p-3 text-sm space-y-2">
            {changes.length > 0 && (
              <ul className="space-y-1.5">
                {changes.map((c, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {c.before === c.after ? (
                      <span className="text-muted-foreground">{c.after}</span>
                    ) : (
                      <>
                        <span className="text-muted-foreground line-through">{c.before}</span>
                        <ArrowRight className="size-3.5 text-muted-foreground" />
                        <span className="font-medium">{c.after}</span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {unchanged && (
              <p className="text-xs text-muted-foreground">
                Aucun mois cité dans le titre ou les libellés : ils sont repris tels quels.
              </p>
            )}
            <p className="text-xs text-muted-foreground border-t pt-2">
              Émise aujourd’hui ({formatDate(plan.issuedAt)})
              {plan.dueDate
                ? `, échéance le ${formatDate(plan.dueDate)} (même délai : ${plan.dueOffsetDays} j)`
                : ", sans échéance"}
              . Numéro attribué à la création, dans la série du client.
            </p>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={creating}>
              Annuler
            </Button>
            <Button onClick={handleConfirm} disabled={creating || !yearValid}>
              {creating && <Loader2 className="size-4 mr-2 animate-spin" />}
              Créer le brouillon
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
