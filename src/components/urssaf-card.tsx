import { useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { formatCurrency } from "@/components/line-items"
import { UrssafDeclarationDialog } from "@/components/urssaf-declaration-dialog"
import { taskDueClass, taskDueLabel, taskDueState } from "@/lib/tasks"
import { dayKey } from "@/lib/quote-terms"
import type { TrackedPeriod } from "@/lib/urssaf-declarations"

/** « 1er février », « 30 avril » */
function frDay(d: Date) {
  const month = d.toLocaleDateString("fr-FR", { month: "long" })
  return `${d.getDate() === 1 ? "1er" : d.getDate()} ${month}`
}

/** Tableau de bord : déclarations URSSAF à faire, retards d'abord. Rien à déclarer : pas de carte. */
export function UrssafCard({ items }: { items: TrackedPeriod[] }) {
  const [target, setTarget] = useState<TrackedPeriod | null>(null)
  if (items.length === 0) return null

  return (
    <div className="bg-card overflow-hidden rounded-2xl border">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-6 pt-5 pb-3">
        <h2 className="text-[17px] font-medium tracking-tight">À déclarer à l’URSSAF</h2>
        <p className="text-muted-foreground text-[13px]">
          {items.length} déclaration{items.length > 1 ? "s" : ""}
        </p>
      </div>
      <div className="rule-dotted mx-6" />
      <div className="divide-border/70 divide-y px-3 py-2">
        {items.map((p) => {
          const deadline = dayKey(p.deadline)
          return (
            <div key={`${p.frequency}-${p.year}-${p.period}`} className="flex items-center gap-3 rounded-xl px-3 py-2.5">
              <Link
                href={`/dashboard/administratif/fiscal?year=${p.year}`}
                className="min-w-0 flex-1 rounded-lg transition-colors hover:text-foreground/80"
              >
                <p className="truncate text-[14px] first-letter:uppercase">
                  {p.shortLabel} <span className="text-muted-foreground">· CA {formatCurrency(p.brut)}</span>
                </p>
                <p className="text-muted-foreground truncate text-xs">
                  <span className={taskDueClass(taskDueState(false, deadline))}>
                    {p.status === "LATE" ? taskDueLabel(deadline) : `Au plus tard le ${frDay(p.deadline)}`}
                  </span>
                  {" · "}à payer ≈ {formatCurrency(p.urssaf)}
                </p>
              </Link>
              <Button variant="outline" size="sm" onClick={() => setTarget(p)}>
                Marquer déclarée
              </Button>
            </div>
          )
        })}
      </div>
      <UrssafDeclarationDialog target={target} onOpenChange={(open) => !open && setTarget(null)} />
    </div>
  )
}
