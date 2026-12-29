import { useState } from "react"
import Link from "next/link"
import { AlertTriangle, Loader2, ReceiptText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { ConvertMode, QuoteInvoice } from "@/app/actions/quotes"
import { depositAmount } from "@/lib/quote-terms"

function formatCurrency(n: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(n)
}

/** Mode proposé d'emblée : solde s'il y a des acomptes, sinon facture complète. */
export function defaultConvertMode(invoices: QuoteInvoice[]): ConvertMode {
  return invoices.some((i) => i.type === "DEPOSIT") ? "BALANCE" : "FULL"
}

/**
 * Conversion du devis en facture : complète, d'acompte (X % du total) ou de
 * solde (lignes du devis moins les acomptes déjà facturés). Avertit si le
 * devis a déjà été facturé.
 */
export function QuoteConvertDialog({
  contactId,
  total,
  invoices,
  defaultDepositRate,
  disabled,
  onConvert,
}: {
  contactId: string
  total: number
  invoices: QuoteInvoice[]
  defaultDepositRate: number | null
  disabled?: boolean
  onConvert: (options: { mode: ConvertMode; percent?: number; force?: boolean }) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<ConvertMode>(defaultConvertMode(invoices))
  const [percent, setPercent] = useState(String(defaultDepositRate ?? 30))
  const [force, setForce] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const deposits = invoices.filter((i) => i.type === "DEPOSIT")
  const finals = invoices.filter((i) => i.type !== "DEPOSIT")
  const depositsTotal = deposits.reduce((s, i) => s + i.total, 0)
  const pct = parseFloat(percent.replace(",", "."))
  const pctValid = Number.isFinite(pct) && pct > 0 && pct <= 100
  const alreadyInvoiced = finals.length > 0
  const needsForce = alreadyInvoiced || (mode === "FULL" && deposits.length > 0)

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      await onConvert({ mode, percent: mode === "DEPOSIT" ? pct : undefined, force: needsForce ? force : undefined })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const options: { value: ConvertMode; title: string; hint: string; hidden?: boolean }[] = [
    {
      value: "FULL",
      title: "Facture complète",
      hint: `Toutes les lignes du devis, ${formatCurrency(total)} HT.`,
    },
    {
      value: "DEPOSIT",
      title: "Facture d'acompte",
      hint: "Un pourcentage du devis, à facturer à la commande.",
    },
    {
      value: "BALANCE",
      title: "Facture de solde",
      hint: `Lignes du devis moins les acomptes déjà facturés : ${formatCurrency(total - depositsTotal)} HT.`,
      hidden: deposits.length === 0,
    },
  ]

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setMode(defaultConvertMode(invoices))
          setForce(false)
          setError(null)
          setOpen(true)
        }}
        disabled={disabled}
        title="Créer une facture brouillon à partir de ce devis"
      >
        <ReceiptText className="size-3.5 mr-1.5" />
        Convertir en facture
      </Button>
      <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Convertir en facture</DialogTitle>
            <DialogDescription>
              Une facture brouillon est créée, liée au devis, et le devis passe en « Accepté ». Vous pourrez la
              relire avant de l&apos;envoyer.
            </DialogDescription>
          </DialogHeader>

          {invoices.length > 0 && (
            <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <p className="mb-1 text-xs font-medium text-muted-foreground">Déjà facturé sur ce devis</p>
              <ul className="space-y-0.5">
                {invoices.map((inv) => (
                  <li key={inv.id} className="flex justify-between gap-3">
                    <Link
                      href={`/dashboard/contacts/${contactId}/invoices/${inv.id}`}
                      className="font-mono text-xs hover:underline"
                    >
                      {inv.number}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {inv.type === "DEPOSIT" ? "Acompte" : inv.type === "BALANCE" ? "Solde" : "Facture"} ·{" "}
                      <span className="num">{formatCurrency(inv.total)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="space-y-2">
            {options
              .filter((o) => !o.hidden)
              .map((o) => (
                <label
                  key={o.value}
                  className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${
                    mode === o.value ? "border-foreground/40 bg-muted/50" : ""
                  }`}
                >
                  <input
                    type="radio"
                    name="convert-mode"
                    className="mt-0.5 accent-primary"
                    checked={mode === o.value}
                    onChange={() => setMode(o.value)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{o.title}</span>
                    <span className="block text-xs text-muted-foreground">{o.hint}</span>
                    {o.value === "DEPOSIT" && mode === "DEPOSIT" && (
                      <span className="mt-2 flex items-center gap-2">
                        <Input
                          inputMode="decimal"
                          value={percent}
                          onChange={(e) => setPercent(e.target.value)}
                          className="h-8 w-20 text-sm"
                          aria-label="Pourcentage d'acompte"
                        />
                        <span className="text-sm text-muted-foreground">
                          % soit{" "}
                          <span className="num font-medium text-foreground">
                            {pctValid ? formatCurrency(depositAmount(total, pct)) : "—"}
                          </span>{" "}
                          HT
                        </span>
                      </span>
                    )}
                  </span>
                </label>
              ))}
          </div>

          {needsForce && (
            <label className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
              <input
                type="checkbox"
                checked={force}
                onChange={(e) => setForce(e.target.checked)}
                className="mt-0.5 size-4 accent-primary"
              />
              <span className="flex gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                {alreadyInvoiced
                  ? "Ce devis a déjà été facturé. Je confirme vouloir créer une autre facture."
                  : "Des acomptes ont déjà été facturés : la facture de solde les déduit. Je confirme vouloir une facture complète."}
              </span>
            </label>
          )}

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              Annuler
            </Button>
            <Button
              onClick={submit}
              disabled={busy || (mode === "DEPOSIT" && !pctValid) || (needsForce && !force)}
            >
              {busy && <Loader2 className="size-3.5 mr-1.5 animate-spin" />}
              {busy ? "Création…" : "Créer la facture"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
