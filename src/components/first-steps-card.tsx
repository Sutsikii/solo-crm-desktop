import Link from "next/link"
import { ArrowRight, Check } from "lucide-react"
import type { FirstStep } from "@/lib/first-steps"
import { cn } from "@/lib/utils"

/** Tableau de bord d'une installation neuve : ce qu'il faut régler avant la première facture. */
export function FirstStepsCard({ steps }: { steps: FirstStep[] }) {
  if (steps.length === 0) return null
  const left = steps.filter((s) => !s.done).length

  return (
    <div className="bg-card overflow-hidden rounded-2xl border">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-6 pt-5 pb-3">
        <h2 className="text-[17px] font-medium tracking-tight">Premiers pas</h2>
        <p className="text-muted-foreground text-[13px]">
          {left} étape{left > 1 ? "s" : ""} à faire
        </p>
      </div>
      <div className="rule-dotted mx-6" />
      <div className="divide-border/70 divide-y px-3 py-2">
        {steps.map((s) => (
          <Link
            key={s.href}
            href={s.href}
            className="group flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:text-foreground/80"
          >
            <span
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-full border",
                s.done && "bg-primary text-primary-foreground border-primary"
              )}
            >
              {s.done && <Check className="size-3" aria-label="Fait" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className={cn("block truncate text-[14px]", s.done && "text-muted-foreground")}>{s.title}</span>
              <span className="text-muted-foreground block text-xs">{s.hint}</span>
            </span>
            {!s.done && <ArrowRight className="text-muted-foreground size-4 shrink-0" />}
          </Link>
        ))}
      </div>
    </div>
  )
}
