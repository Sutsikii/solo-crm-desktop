// Dépenses : saisie/modification avec justificatif, visionneuse du justificatif
// et import d'un CSV.
import { useEffect, useRef, useState } from "react"
import { Download, FileUp, Loader2, Paperclip, Trash2, X } from "lucide-react"
import {
  addExpenses,
  attachExpenseDocument,
  deleteExpense,
  readExpenseDocument,
  removeExpenseDocument,
  updateExpense,
  type ExpenseInput,
  type KnownSupplier,
} from "@/app/actions/expenses"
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
import { saveFile } from "@/lib/desktop-bridge"
import { EXPENSE_CATEGORIES, categoryLabel, parseExpensesCsv, type ExpenseEntry, type ParsedExpense } from "@/lib/expenses"
import { PAYMENT_METHODS, UNKNOWN_PAYMENT_METHOD_LABEL, paymentMethodLabel } from "@/lib/payment-methods"
import { formatReceiptDate, parseCsvAmount } from "@/lib/receipts-book"

const UNKNOWN = "UNKNOWN"
const DOCUMENT_TYPES = "application/pdf,image/jpeg,image/png,image/gif,image/webp"

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Nouvelle dépense, modification, ou copie d'une dépense existante à la date du jour. */
export type ExpenseTarget = { mode: "new" } | { mode: "edit" | "copy"; entry: ExpenseEntry }

export function ExpenseDialog({
  target,
  year,
  suppliers,
  onOpenChange,
}: {
  target: ExpenseTarget | null
  year: number
  suppliers: KnownSupplier[]
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {target && (
          <ExpenseForm
            key={target.mode === "new" ? "new" : `${target.mode}-${target.entry.id}`}
            target={target}
            year={year}
            suppliers={suppliers}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ExpenseForm({
  target,
  year,
  suppliers,
  onDone,
}: {
  target: ExpenseTarget
  year: number
  suppliers: KnownSupplier[]
  onDone: () => void
}) {
  const source = target.mode === "new" ? null : target.entry
  const editing = target.mode === "edit" ? target.entry : null
  const today = todayInput()
  const [date, setDate] = useState(
    editing ? editing.paidAt.slice(0, 10) : today.startsWith(String(year)) ? today : `${year}-01-01`
  )
  const [amount, setAmount] = useState(source ? String(source.amount).replace(".", ",") : "")
  const [supplier, setSupplier] = useState(source?.supplier ?? "")
  const [label, setLabel] = useState(source?.label ?? "")
  const [category, setCategory] = useState(source?.category ?? "")
  const [method, setMethod] = useState<string>(source ? (source.paymentMethod ?? UNKNOWN) : "CARD")
  const [reference, setReference] = useState(editing?.reference ?? "")
  const [file, setFile] = useState<File | null>(null)
  const [removeDocument, setRemoveDocument] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  // Dépense déjà créée quand seul l'envoi du justificatif a échoué : le nouvel
  // essai la met à jour au lieu d'en créer une deuxième.
  const savedId = useRef(editing?.id ?? null)
  const documentName = file?.name ?? (removeDocument ? null : (editing?.documentName ?? null))

  /** Fournisseur déjà connu : reprend sa dernière dépense, sans écraser la saisie. */
  function changeSupplier(value: string) {
    setSupplier(value)
    const known = suppliers.find((s) => s.supplier === value)
    if (!known || source) return
    if (!label) setLabel(known.label)
    if (!category) setCategory(known.category)
    if (known.paymentMethod) setMethod(known.paymentMethod)
  }

  async function run(action: () => Promise<unknown>) {
    setSaving(true)
    setError(null)
    try {
      await action()
      onDone()
    } catch (err) {
      setError(message(err))
    } finally {
      setSaving(false)
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const value = parseCsvAmount(amount)
    if (!value) {
      setError("Montant invalide")
      return
    }
    const data: ExpenseInput = {
      paidAt: date,
      supplier: supplier.trim(),
      label: label.trim(),
      category: category || "OTHER",
      amount: value,
      paymentMethod: method === UNKNOWN ? "" : method,
      reference: reference.trim() || null,
    }
    run(async () => {
      if (savedId.current) await updateExpense(savedId.current, data)
      else savedId.current = (await addExpenses([data]))[0]
      if (file) await attachExpenseDocument(savedId.current, file)
      else if (removeDocument) await removeExpenseDocument(savedId.current)
    })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>{editing ? "Dépense" : "Ajouter une dépense"}</DialogTitle>
        <DialogDescription>
          Achat professionnel, à la date où il est payé. Un remboursement du fournisseur se saisit en négatif.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="exp-date">Date de règlement</FieldLabel>
          <Input id="exp-date" type="date" required value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="exp-amount">Montant TTC (€)</FieldLabel>
          <Input
            id="exp-amount"
            required
            inputMode="decimal"
            placeholder="29,90"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="exp-supplier">Fournisseur</FieldLabel>
          <Input
            id="exp-supplier"
            required
            list="exp-suppliers"
            value={supplier}
            onChange={(e) => changeSupplier(e.target.value)}
          />
          <datalist id="exp-suppliers">
            {suppliers.map((s) => (
              <option key={s.supplier} value={s.supplier} />
            ))}
          </datalist>
        </Field>
        <Field>
          <FieldLabel htmlFor="exp-label">Nature</FieldLabel>
          <Input
            id="exp-label"
            required
            placeholder="Abonnement hébergement"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel>Catégorie</FieldLabel>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger className="w-full" aria-label="Catégorie">
              <SelectValue placeholder="Choisir" />
            </SelectTrigger>
            <SelectContent>
              {EXPENSE_CATEGORIES.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
          <FieldLabel htmlFor="exp-ref">N° de facture ou de ticket</FieldLabel>
          <Input id="exp-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel>Justificatif (PDF ou photo)</FieldLabel>
          <input
            ref={fileRef}
            type="file"
            accept={DOCUMENT_TYPES}
            aria-label="Fichier du justificatif"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) {
                setFile(f)
                setRemoveDocument(false)
              }
              e.target.value = ""
            }}
          />
          <div className="flex min-w-0 items-center gap-1">
            <Button
              type="button"
              variant="outline"
              className="min-w-0 flex-1 justify-start"
              title={documentName ? "Remplacer le justificatif" : undefined}
              onClick={() => fileRef.current?.click()}
            >
              <Paperclip className="size-4" />
              <span className="truncate font-normal">{documentName ?? "Joindre un fichier"}</span>
            </Button>
            {documentName && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Retirer le justificatif"
                onClick={() => {
                  setFile(null)
                  setRemoveDocument(!!editing?.documentName)
                }}
              >
                <X className="size-4" />
              </Button>
            )}
          </div>
        </Field>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <DialogFooter className="items-center">
        {editing && (
          <Button
            type="button"
            variant="ghost"
            className="mr-auto text-destructive hover:text-destructive"
            disabled={saving}
            onClick={() => (confirmDelete ? run(() => deleteExpense(editing.id)) : setConfirmDelete(true))}
            onBlur={() => setConfirmDelete(false)}
          >
            <Trash2 className="size-4" />
            {confirmDelete ? "Confirmer la suppression" : "Supprimer"}
          </Button>
        )}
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

// ── Justificatif ────────────────────────────────────────────────────────────

export function ExpenseDocumentDialog({
  entry,
  onOpenChange,
}: {
  entry: ExpenseEntry | null
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={!!entry} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[85vh] flex-col sm:max-w-4xl">
        {entry && <DocumentViewer key={entry.id} entry={entry} />}
      </DialogContent>
    </Dialog>
  )
}

function DocumentViewer({ entry }: { entry: ExpenseEntry }) {
  const [doc, setDoc] = useState<{ url: string; blob: Blob } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const name = entry.documentName ?? "Justificatif"

  useEffect(() => {
    let url: string | null = null
    let alive = true
    readExpenseDocument(entry.id).then(
      (bytes) => {
        if (!alive) return
        const blob = new Blob([bytes as BlobPart], { type: entry.documentType ?? "application/pdf" })
        url = URL.createObjectURL(blob)
        setDoc({ url, blob })
      },
      (err) => alive && setError(message(err))
    )
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [entry.id, entry.documentType])

  async function download() {
    if (!doc) return
    try {
      await saveFile(name, doc.blob)
    } catch (err) {
      setError(message(err))
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="truncate pr-8">{name}</DialogTitle>
        <DialogDescription>
          {entry.supplier} · {formatReceiptDate(entry.paidAt)} · {formatCurrency(entry.amount)}
        </DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-hidden rounded-lg border bg-muted/30">
        {error ? (
          <p className="p-6 text-center text-sm text-destructive">{error}</p>
        ) : !doc ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : entry.documentType?.startsWith("image/") ? (
          <img src={doc.url} alt={name} className="size-full object-contain" />
        ) : (
          <iframe src={doc.url} title={name} className="size-full" />
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={download} disabled={!doc}>
          <Download className="size-4" />
          Enregistrer sous…
        </Button>
      </DialogFooter>
    </>
  )
}

// ── Import CSV ──────────────────────────────────────────────────────────────

export function ImportExpensesDialog({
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
  const [entries, setEntries] = useState<ParsedExpense[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  async function handleFile(file: File) {
    setFileName(file.name)
    const result = parseExpensesCsv(await file.text())
    setEntries(result.entries)
    setErrors(result.errors)
  }

  async function handleImport() {
    setSaving(true)
    try {
      await addExpenses(entries)
      onImported(Array.from(new Set(entries.map((e) => Number(e.paidAt.slice(0, 4))))))
      onDone()
    } catch (err) {
      setErrors([message(err)])
    } finally {
      setSaving(false)
    }
  }

  const total = entries.reduce((s, e) => s + e.amount, 0)

  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle>Importer des dépenses</DialogTitle>
        <DialogDescription>
          Fichier CSV avec une ligne d'en-têtes : Date, Fournisseur, Nature, Catégorie, Montant, Mode de règlement,
          Référence. Seuls Date (JJ/MM/AAAA), Fournisseur et Montant sont obligatoires.
        </DialogDescription>
      </DialogHeader>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        aria-label="Fichier CSV"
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
        <ul className="max-h-40 space-y-0.5 overflow-auto rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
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
                <TableHead>Fournisseur</TableHead>
                <TableHead>Nature</TableHead>
                <TableHead>Règlement</TableHead>
                <TableHead className="text-right">Montant</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((e, i) => (
                <TableRow key={i}>
                  <TableCell className="text-sm tabular-nums">{formatReceiptDate(e.paidAt)}</TableCell>
                  <TableCell className="text-sm">{e.supplier}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {e.label} · {categoryLabel(e.category)}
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
            {entries.length} dépense{entries.length > 1 ? "s" : ""} · {formatCurrency(total)}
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
