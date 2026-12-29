import Link from "next/link"
import type { PendingQuote } from "@/app/actions/quotes"
import { QuoteReminderButton } from "@/components/quote-reminder-button"

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(new Date(iso))
}

function expiry(q: PendingQuote) {
  if (q.daysLeft === null) return "Sans date de validité"
  if (q.daysLeft === 0) return "Expire ce soir"
  if (q.daysLeft === 1) return "Expire demain"
  return `Expire dans ${q.daysLeft} jours`
}

/** Tableau de bord : devis envoyés sans réponse, ceux qui expirent le plus tôt d'abord, avec relance. */
export function PendingQuotesCard({ items }: { items: PendingQuote[] }) {
  if (items.length === 0) return null
  const total = items.reduce((s, q) => s + q.total, 0)
  const soon = items.filter((q) => q.daysLeft !== null && q.daysLeft <= 7)

  return (
    <div className="bg-card overflow-hidden rounded-2xl border">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-6 pt-5 pb-3">
        <h2 className="text-[17px] font-medium tracking-tight">Devis en attente</h2>
        <p className="text-muted-foreground text-[13px]">
          {soon.length > 0 && (
            <>
              <span className="text-amber-700 dark:text-amber-400">
                {soon.length} expire{soon.length > 1 ? "nt" : ""} sous 7 jours
              </span>
              {" · "}
            </>
          )}
          {items.length} devis · {formatCurrency(total)} HT
        </p>
      </div>
      <div className="rule-dotted mx-6" />
      <div className="divide-border/70 divide-y px-3 py-2">
        {items.map((q) => (
          <div key={q.id} className="flex items-center gap-3 rounded-xl px-3 py-2.5">
            <Link
              href={`/dashboard/contacts/${q.contactId}/quotes/${q.id}`}
              className="min-w-0 flex-1 rounded-lg transition-colors hover:text-foreground/80"
            >
              <p className="truncate text-[14px]">
                {q.contactName} <span className="num text-muted-foreground">· {q.number}</span>
              </p>
              <p className="text-muted-foreground truncate text-xs">
                <span className={q.daysLeft !== null && q.daysLeft <= 7 ? "text-amber-700 dark:text-amber-400" : ""}>
                  {expiry(q)}
                </span>
                {q.sentAt && <> · envoyé le {formatDate(q.sentAt)}</>}
                {q.reminderCount > 0 && (
                  <>
                    {" · "}
                    {q.reminderCount} relance{q.reminderCount > 1 ? "s" : ""}
                    {q.lastReminderAt && <>, la dernière le {formatDate(q.lastReminderAt)}</>}
                  </>
                )}
              </p>
            </Link>
            <p className="num shrink-0 text-[14px]">{formatCurrency(q.total)}</p>
            <QuoteReminderButton quoteId={q.id} reminderCount={q.reminderCount} hasEmail={q.hasEmail} />
          </div>
        ))}
      </div>
    </div>
  )
}
