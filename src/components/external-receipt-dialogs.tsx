// Recettes hors CRM du livre des recettes : saisie/modification d'une recette
// et import d'un CSV (ex. encaissements des années avant Solo CRM).
import { useRef, useState } from "react"
import { FileUp, Loader2, Trash2 } from "lucide-react"
import {
  addExternalReceipts,
  deleteExternalReceipt,
  updateExternalReceipt,
  type ExternalReceiptInput,
} from "@/app/actions/receipts"
import { todayInput } from "@/components/mark-paid-dialog"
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { PaymentMethod } from "@/lib/enums"
import { PAYMENT_METHODS, UNKNOWN_PAYMENT_METHOD_LABEL, paymentMethodLabel } from "@/lib/payment-methods"
import {
  formatReceiptDate,
  parseCsvAmount,
  parseExternalReceiptsCsv,
  type ParsedExternalReceipt,
  type ReceiptEntry,
} from "@/lib/receipts-book"

const UNKNOWN = "UNKNOWN"

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

/** Recette à modifier (entrée du livre) ou `"new"` pour en saisir une. */
export type ExternalReceiptTarget = ReceiptEntry | "new"

export function ExternalReceiptDialog({
  target,
  defaultYear,
  onOpenChange,
}: {
  target: ExternalReceiptTarget | null
  defaultYear: number
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {target && (
          <ExternalReceiptForm
            key={target === "new" ? "new" : target.id}
            entry={target === "new" ? null : target}
            defaultYear={defaultYear}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ExternalReceiptForm({
  entry,
  defaultYear,
  onDone,
}: {
  entry: ReceiptEntry | null
  defaultYear: number
  onDone: () => void
}) {
  const today = todayInput()
  const [date, setDate] = useState(
    entry ? entry.paidAt.slice(0, 10) : today.startsWith(String(defaultYear)) ? today : `${defaultYear}-01-01`
  )
  const [client, setClient] = useState(entry?.client ?? "")
  const [label, setLabel] = useState(entry?.title ?? "Prestation")
  const [amount, setAmount] = useState(entry ? String(entry.amount).replace(".", ",") : "")
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [method, setMethod] = useState<string>(entry?.paymentMethod ?? UNKNOWN)
  const [reference, setReference] = useState(entry?.number ?? "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(action: () => Promise<unknown>) {
    setSaving(true)
    setError(null)
    try {
      await action()
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const value = parseCsvAmount(amount)
    if (value === null || value === 0) {
      setError("Montant invalide")
      return
    }
    const data: ExternalReceiptInput = {
      paidAt: date,
      client: client.trim() || null,
      label: label.trim(),
      amount: value,
      paymentMethod: method === UNKNOWN ? "" : (method as PaymentMethod),
      reference: reference.trim() || null,
    }
    run(() => (entry ? updateExternalReceipt(entry.id, data) : addExternalReceipts([data])))
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>{entry ? "Recette hors CRM" : "Ajouter une recette hors CRM"}</DialogTitle>
        <DialogDescription>
          Encaissement dont la facture a été faite ailleurs (par exemple avant Solo CRM). Il compte dans le livre des
          recettes, le suivi fiscal et l'historique.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="ext-date">Date d'encaissement</FieldLabel>
          <Input id="ext-date" type="date" required value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="ext-amount">Montant (€)</FieldLabel>
          <Input
            id="ext-amount"
            required
            inputMode="decimal"
            placeholder="700,00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="ext-client">Client</FieldLabel>
          <Input id="ext-client" value={client} onChange={(e) => setClient(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="ext-label">Nature</FieldLabel>
          <Input id="ext-label" required value={label} onChange={(e) => setLabel(e.target.value)} />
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
              <SelectItem value={UNKNOWN}>{UNKNOWN_PAYMENT_METHOD_LABEL}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="ext-ref">N° de facture (facultatif)</FieldLabel>
          <Input id="ext-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </div>
      <DialogFooter className="items-center">
        {entry && (
          <Button
            type="button"
            variant="ghost"
            className="mr-auto text-destructive hover:text-destructive"
            disabled={saving}
            onClick={() => (confirmDelete ? run(() => deleteExternalReceipt(entry.id)) : setConfirmDelete(true))}
            onBlur={() => setConfirmDelete(false)}
          >
            <Trash2 className="size-4" />
            {confirmDelete ? "Confirmer la suppression" : "Supprimer"}
          </Button>
        )}
        {error && <span className="mr-auto text-xs text-destructive">{error}</span>}
        <Button type="button" variant="outline" onClick={onDone} disabled={saving}>
          Annuler
        </Button>
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="size-4 mr-2 animate-spin" />}
          Enregistrer
        </Button>
      </DialogFooter>
    </form>
  )
}

export function ImportExternalReceiptsDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported: (years: number[]) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {open && <ImportForm onDone={() => onOpenChange(false)} onImported={onImported} />}
      </DialogContent>
    </Dialog>
  )
}

function ImportForm({ onDone, onImported }: { onDone: () => void; onImported: (years: number[]) => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [entries, setEntries] = useState<ParsedExternalReceipt[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  async function handleFile(file: File) {
    setFileName(file.name)
    const result = parseExternalReceiptsCsv(await file.text())
    setEntries(result.entries)
    setErrors(result.errors)
  }

  async function handleImport() {
    setSaving(true)
    try {
      await addExternalReceipts(
        entries.map((e) => ({ ...e, paymentMethod: e.paymentMethod as PaymentMethod | "" }))
      )
      onImported(Array.from(new Set(entries.map((e) => Number(e.paidAt.slice(0, 4))))))
      onDone()
    } catch (err) {
      setErrors([err instanceof Error ? err.message : String(err)])
    } finally {
      setSaving(false)
    }
  }

  const total = Math.round(entries.reduce((s, e) => s + e.amount, 0) * 100) / 100

  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle>Importer des recettes hors CRM</DialogTitle>
        <DialogDescription>
          Fichier CSV (séparateur « ; » ou « , »), avec une ligne d'en-têtes : Date, Client, Nature, Montant, Mode de
          règlement, N° de pièce. Seules Date (JJ/MM/AAAA) et Montant sont obligatoires.
        </DialogDescription>
      </DialogHeader>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) handleFile(f)
          e.target.value = ""
        }}
      />
      <Button variant="outline" onClick={() => fileRef.current?.click()}>
        <FileUp className="size-4" />
        {fileName ?? "Choisir un fichier CSV"}
      </Button>

      {errors.length > 0 && (
        <ul className="space-y-0.5 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}

      {entries.length > 0 && (
        <div className="max-h-72 overflow-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Client</TableHead>
                <TableHead>Nature</TableHead>
                <TableHead>Règlement</TableHead>
                <TableHead className="text-right">Montant</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((e, i) => (
                <TableRow key={i}>
                  <TableCell className="text-sm tabular-nums">{formatReceiptDate(e.paidAt)}</TableCell>
                  <TableCell className="text-sm">{e.client ?? "—"}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {e.reference ? `${e.reference} – ` : ""}
                    {e.label}
                  </TableCell>
                  <TableCell className="text-sm">{paymentMethodLabel(e.paymentMethod)}</TableCell>
                  <TableCell className="text-right text-sm tabular-nums">{formatCurrency(e.amount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <DialogFooter className="items-center">
        {entries.length > 0 && (
          <span className="mr-auto text-xs text-muted-foreground">
            {entries.length} recette{entries.length > 1 ? "s" : ""} · {formatCurrency(total)}
          </span>
        )}
        <Button type="button" variant="outline" onClick={onDone} disabled={saving}>
          Annuler
        </Button>
        <Button onClick={handleImport} disabled={saving || entries.length === 0 || errors.length > 0}>
          {saving && <Loader2 className="size-4 mr-2 animate-spin" />}
          Importer
        </Button>
      </DialogFooter>
    </div>
  )
}
