import { Check, X } from "lucide-react"
import { cn } from "@/lib/utils"

export type Step = { label: string }

/**
 * Frise de progression compacte : ● Brouillon ┈┈ ● Envoyée ┈┈ ○ Payée.
 * `current` = index de l'étape atteinte ; `tone` colore la dernière étape atteinte
 * (succès vert, échec rouge) ; `cancelled` grise toute la frise.
 */
export function StatusSteps({
  steps,
  current,
  tone = "default",
  cancelled = false,
  className,
}: {
  steps: Step[]
  current: number
  tone?: "default" | "success" | "danger"
  cancelled?: boolean
  className?: string
}) {
  return (
    <ol className={cn("flex items-center gap-2", cancelled && "opacity-60", className)}>
      {steps.map((step, i) => {
        const reached = i <= current
        const isCurrent = i === current
        const failed = isCurrent && tone === "danger"
        return (
          <li key={step.label} className="flex items-center gap-2">
            {i > 0 && (
              <span
                aria-hidden
                className={cn(
                  "h-px w-6 border-t border-dotted",
                  reached ? "border-foreground/40" : "border-foreground/15"
                )}
              />
            )}
            <span
              className={cn(
                "flex size-[18px] shrink-0 items-center justify-center rounded-full",
                !reached && "border-foreground/20 border border-dashed",
                reached && !isCurrent && "bg-foreground text-background",
                isCurrent && tone === "default" && "bg-foreground text-background",
                isCurrent && tone === "success" && "bg-emerald-600 text-white",
                failed && "bg-red-500 text-white"
              )}
            >
              {reached &&
                (failed ? (
                  <X className="size-2.5" strokeWidth={3} />
                ) : (
                  <Check className="size-2.5" strokeWidth={3} />
                ))}
            </span>
            <span
              className={cn(
                "text-[13px] whitespace-nowrap",
                reached ? "text-foreground" : "text-muted-foreground",
                failed && "text-red-600 dark:text-red-400"
              )}
            >
              {step.label}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
