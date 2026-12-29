import Link from "next/link"
import { ChevronRight } from "lucide-react"
import type { ActivityItem, ActivityKind } from "@/app/actions/activity"
import { DeleteActivityButton } from "@/components/delete-activity-button"

const kindLabel: Record<ActivityKind, string> = {
  CONTACT_CREATED: "Contact créé",
  STATUS_CHANGE: "Changement de statut",
  NOTE: "Note ajoutée",
  EMAIL_SENT: "E-mail envoyé",
  EMAIL_RECEIVED: "E-mail reçu",
  QUOTE_CREATED: "Devis créé",
  QUOTE_STATUS: "Réponse à un devis",
  INVOICE_CREATED: "Facture créée",
  INVOICE_PAID: "Facture payée",
}

const kindDotClass: Record<ActivityKind, string> = {
  CONTACT_CREATED: "bg-foreground/70",
  STATUS_CHANGE: "bg-amber-500",
  NOTE: "bg-foreground/40",
  EMAIL_SENT: "bg-foreground/40",
  EMAIL_RECEIVED: "bg-sky-500",
  QUOTE_CREATED: "bg-violet-500",
  QUOTE_STATUS: "bg-violet-500",
  INVOICE_CREATED: "bg-foreground/70",
  INVOICE_PAID: "bg-emerald-500",
}

const statusLabels: Record<string, string> = {
  LEAD: "Lead",
  PROSPECT: "Prospect",
  CLIENT: "Client",
  INACTIVE: "Inactif",
}

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

function formatStamp(iso: string) {
  const d = new Date(iso)
  const sameDay = new Date().toDateString() === d.toDateString()
  return sameDay
    ? new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(d)
    : new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit" }).format(d)
}

function formatFull(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" }).format(new Date(iso))
}

function ActivityRow({ item, isLast }: { item: ActivityItem; isLast: boolean }) {
  // Seuls les événements de contact (hors création) se suppriment ; devis et factures ont leur propre page.
  const deletable = !!item.eventId && item.kind !== "CONTACT_CREATED"
  return (
    <div className="group relative">
    <Link
      href={item.href}
      className={`grid grid-cols-[3rem_14px_1fr] gap-x-3 rounded-xl px-3 transition-colors hover:bg-muted ${deletable ? "pr-10" : ""}`}
    >
      <time
        dateTime={item.at}
        title={formatFull(item.at)}
        className="text-muted-foreground pt-2.5 font-mono text-[12px] leading-5"
      >
        {formatStamp(item.at)}
      </time>

      <div className="relative flex justify-center">
        {!isLast && <span aria-hidden className="bg-border absolute top-[22px] -bottom-2.5 w-px" />}
        <span className={`relative mt-[17px] size-[7px] rounded-full ${kindDotClass[item.kind]}`} />
      </div>

      <div className="min-w-0 py-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[14px] leading-5">
            {kindLabel[item.kind]} <span className="text-muted-foreground">· {item.contactName}</span>
          </span>
          {item.amount !== null && (
            <span
              className={`num shrink-0 text-[13px] ${item.kind === "INVOICE_PAID" ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}
            >
              {item.kind === "INVOICE_PAID" ? "+" : ""}
              {formatCurrency(item.amount)}
            </span>
          )}
        </div>

        {item.kind === "STATUS_CHANGE" && item.fromStatus && item.toStatus ? (
          <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[12.5px]">
            <span className="text-muted-foreground line-through decoration-muted-foreground/50">
              {statusLabels[item.fromStatus] ?? item.fromStatus}
            </span>
            <ChevronRight className="text-muted-foreground/60 size-3" />
            <span className="text-emerald-700 dark:text-emerald-400">{statusLabels[item.toStatus] ?? item.toStatus}</span>
          </div>
        ) : (
          item.detail && (
            <p className="text-muted-foreground mt-0.5 truncate text-[13px]">{item.detail}</p>
          )
        )}
      </div>
    </Link>
    {deletable && (
      <DeleteActivityButton
        eventId={item.eventId!}
        label={`${kindLabel[item.kind]} · ${item.contactName}`}
        preview={item.detail}
        className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      />
    )}
    </div>
  )
}

// Données chargées par la page (anciennement un Server Component async).
export function RecentActivity({ items }: { items: ActivityItem[] }) {
  if (items.length === 0) return null

  return (
    <div className="bg-card overflow-hidden rounded-2xl border">
      <div className="flex items-baseline justify-between px-6 pt-5 pb-3">
        <h2 className="text-[17px] font-medium tracking-tight">Activité récente</h2>
        <span className="text-muted-foreground text-[13px]">{items.length} dernières actions</span>
      </div>
      <div className="rule-dotted mx-6" />
      <div className="px-3 py-2">
        {items.map((item, i) => (
          <ActivityRow key={item.id} item={item} isLast={i === items.length - 1} />
        ))}
      </div>
    </div>
  )
}
