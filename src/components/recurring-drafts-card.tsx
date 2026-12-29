import Link from "next/link"
import { ChevronRight } from "lucide-react"
import type { RecurringDraft } from "@/app/actions/recurring"
import { formatCurrency } from "@/components/line-items"

/** Tableau de bord : factures récurrentes préparées, à relire et envoyer. */
export function RecurringDraftsCard({ items }: { items: RecurringDraft[] }) {
  if (items.length === 0) return null
  const total = items.reduce((s, i) => s + i.total, 0)

  return (
    <div className="bg-card overflow-hidden rounded-2xl border">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-6 pt-5 pb-3">
        <h2 className="text-[17px] font-medium tracking-tight">Factures récurrentes à envoyer</h2>
        <p className="text-muted-foreground text-[13px]">
          {items.length} brouillon{items.length > 1 ? "s" : ""} · {formatCurrency(total)}
        </p>
      </div>
      <div className="rule-dotted mx-6" />
      <div className="divide-border/70 divide-y px-3 py-2">
        {items.map((inv) => (
          <Link
            key={inv.id}
            href={`/dashboard/contacts/${inv.contactId}/invoices/${inv.id}`}
            className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:text-foreground/80"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px]">{inv.contactName}</span>
              <span className="text-muted-foreground block truncate text-xs">{inv.title}</span>
            </span>
            <span className="num shrink-0 text-[14px]">{formatCurrency(inv.total)}</span>
            <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
          </Link>
        ))}
      </div>
    </div>
  )
}
