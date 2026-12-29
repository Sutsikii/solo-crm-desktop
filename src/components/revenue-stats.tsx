import Link from "next/link"
import { ArrowUpRight } from "lucide-react"

function formatCurrency(amount: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount)
}

// Données chargées par la page (anciennement un Server Component async).
export function RevenueStats({ stats }: { stats: { paid: number; depositOnly: number; pending: number } | null }) {
  if (!stats) return null

  const cards = [
    { label: "Chiffre d'affaires", value: stats.paid, hint: "encaissé", dot: "bg-emerald-500" },
    { label: "Acomptes reçus", value: stats.depositOnly, hint: "solde en attente", dot: "bg-sky-500" },
    { label: "À encaisser", value: stats.pending, hint: "acceptés non payés", dot: "bg-amber-500" },
  ]

  return (
    <Link
      href="/dashboard/administratif/invoices"
      className="group bg-card grid rounded-2xl border transition-colors hover:border-black/[0.12] dark:hover:border-white/[0.16] md:grid-cols-3"
    >
      {cards.map((card, i) => (
        <div
          key={card.label}
          className={`relative flex flex-col gap-3 px-6 py-5 ${i > 0 ? "border-t md:border-t-0 md:border-l" : ""}`}
        >
          <div className="flex items-center justify-between">
            <span className="eyebrow">{card.label}</span>
            {i === 0 && (
              <ArrowUpRight className="text-muted-foreground size-4 opacity-0 transition-opacity group-hover:opacity-100" />
            )}
          </div>
          <p className="num text-[34px] leading-none font-light tracking-tight">
            {formatCurrency(card.value)}
          </p>
          <p className="text-muted-foreground flex items-center gap-1.5 text-[13px]">
            <span className={`size-1.5 rounded-full ${card.dot}`} />
            {card.hint}
          </p>
        </div>
      ))}
    </Link>
  )
}
