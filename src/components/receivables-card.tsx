import Link from "next/link"
import type { Receivable } from "@/app/actions/invoices"
import { InvoiceReminderButton } from "@/components/invoice-reminder-button"

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(new Date(iso))
}

/** Tableau de bord : factures envoyées non payées, en retard d'abord, avec bouton de relance. */
export function ReceivablesCard({ items }: { items: Receivable[] }) {
  if (items.length === 0) return null
  const late = items.filter((i) => i.status === "OVERDUE")
  const lateTotal = late.reduce((s, i) => s + i.total, 0)

  return (
    <div className="bg-card overflow-hidden rounded-2xl border">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-6 pt-5 pb-3">
        <h2 className="text-[17px] font-medium tracking-tight">À encaisser</h2>
        <p className="text-muted-foreground text-[13px]">
          {late.length > 0 ? (
            <span className="text-destructive">
              {late.length} en retard · {formatCurrency(lateTotal)}
            </span>
          ) : (
            "Aucun retard"
          )}
          {" · "}
          {items.length} facture{items.length > 1 ? "s" : ""} en attente
        </p>
      </div>
      <div className="rule-dotted mx-6" />
      <div className="divide-border/70 divide-y px-3 py-2">
        {items.map((inv) => (
          <div key={inv.id} className="flex items-center gap-3 rounded-xl px-3 py-2.5">
            <Link
              href={`/dashboard/contacts/${inv.contactId}/invoices/${inv.id}`}
              className="min-w-0 flex-1 rounded-lg transition-colors hover:text-foreground/80"
            >
              <p className="truncate text-[14px]">
                {inv.contactName} <span className="num text-muted-foreground">· {inv.number}</span>
              </p>
              <p className="text-muted-foreground truncate text-xs">
                {inv.status === "OVERDUE" ? (
                  <span className="text-destructive">
                    En retard de {inv.daysLate} jour{inv.daysLate > 1 ? "s" : ""}
                  </span>
                ) : inv.dueDate ? (
                  <>Échéance le {formatDate(inv.dueDate)}</>
                ) : (
                  <>Sans échéance</>
                )}
                {inv.credited > 0 && <> · avoir de {formatCurrency(inv.credited)} déduit</>}
                {inv.reminderCount > 0 && (
                  <>
                    {" · "}
                    {inv.reminderCount} relance{inv.reminderCount > 1 ? "s" : ""}
                    {inv.lastReminderAt && <>, la dernière le {formatDate(inv.lastReminderAt)}</>}
                  </>
                )}
              </p>
            </Link>
            <p className="num shrink-0 text-[14px]">{formatCurrency(inv.total)}</p>
            {inv.status === "OVERDUE" && (
              <InvoiceReminderButton invoiceId={inv.id} reminderCount={inv.reminderCount} hasEmail={inv.hasEmail} />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
