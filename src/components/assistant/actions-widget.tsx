// Carte « actions proposées » (outil propose_actions) : l'assistant ne touche
// pas au CRM, l'utilisateur coche ce qu'il garde puis valide ou refuse. Les
// actions sont faites par le backend (assistant_apply_actions), toutes ou aucune.
import { useState } from "react"
import Link from "next/link"
import { ArrowUpRight, Bell, Check, CheckCircle2, ListTodo, Loader2, MessageSquareText, UserRoundCog, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { ProposedAction } from "@/app/actions/assistant"
import { decideActions, describeAction, useAssistant } from "@/lib/assistant-store"
import { statusLabels } from "@/components/contact-status-badge"
import { cn } from "@/lib/utils"

const icons = {
  reminder: Bell,
  task: ListTodo,
  note: MessageSquareText,
  contact_status: UserRoundCog,
  task_done: CheckCircle2,
}

const statusLabel = (s?: string | null) => (s ? statusLabels[s] ?? s : "")

/** Page où l'action se verra une fois faite. */
function actionHref(a: ProposedAction) {
  if (a.type === "reminder") return "/dashboard/calendar"
  if (!a.contactId) return null
  return `/dashboard/contacts/${a.contactId}${a.type === "task" || a.type === "task_done" ? "?tab=taches" : ""}`
}

/** Détail affiché sous le résumé. */
function actionDetail(a: ProposedAction) {
  if (a.type === "note") return a.content
  return a.description ?? null
}

export function ActionsWidget({ proposalId, title, actions }: { proposalId: string; title?: string; actions: ProposedAction[] }) {
  const { decisions } = useAssistant()
  const decision = decisions[proposalId]
  // Les rappels déjà présents dans le calendrier sont décochés d'office.
  const [checked, setChecked] = useState<boolean[]>(() => actions.map((a) => !a.duplicate))
  const status = decision?.status
  const open = !status || status === "error"
  const chosen = checked.flatMap((c, i) => (c ? [i] : []))
  const plural = actions.length > 1

  return (
    <div className="bg-card text-card-foreground overflow-hidden rounded-xl border shadow-xs">
      <div className="flex items-center gap-2 border-b px-4 py-2.5">
        <div className="min-w-0 flex-1 truncate text-sm font-medium">{title || (plural ? "Actions proposées" : "Action proposée")}</div>
        <span
          className={cn(
            "shrink-0 rounded-full px-2 py-0.5 text-[11px]",
            status === "applied"
              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
              : status === "refused"
                ? "bg-muted text-muted-foreground"
                : "bg-amber-500/10 text-amber-700 dark:text-amber-400"
          )}
        >
          {status === "applied" ? "Validé" : status === "refused" ? "Refusé" : status === "applying" ? "En cours…" : "En attente de ta validation"}
        </span>
      </div>
      <ul className="divide-y">
        {actions.map((a, i) => {
          const Icon = icons[a.type] ?? Check
          const done = status === "applied" && decision.chosen.includes(i)
          const dropped = (status === "applied" || status === "refused") && !decision.chosen.includes(i)
          const href = actionHref(a)
          const detail = actionDetail(a)
          return (
            <li key={i} className={cn("flex items-start gap-3 px-4 py-2.5 text-sm", dropped && "opacity-50")}>
              {open ? (
                <input
                  type="checkbox"
                  aria-label={describeAction(a, statusLabel)}
                  checked={checked[i]}
                  onChange={(e) => setChecked((c) => c.map((v, j) => (j === i ? e.target.checked : v)))}
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                />
              ) : done ? (
                <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <X className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              )}
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className={cn(dropped && "line-through")}>{describeAction(a, statusLabel)}</div>
                {detail && <div className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">{detail}</div>}
                {a.duplicate && <div className="mt-0.5 text-xs text-amber-600 dark:text-amber-400">Déjà dans ton calendrier à cette date</div>}
              </div>
              {done && href && (
                <Link href={href} className="shrink-0 text-muted-foreground hover:text-foreground" title="Voir">
                  <ArrowUpRight className="size-4" />
                </Link>
              )}
            </li>
          )
        })}
      </ul>
      {decision?.status === "error" && <div className="border-t bg-destructive/5 px-4 py-2 text-sm text-destructive">{decision.error}</div>}
      {(open || status === "applying") && (
        <div className="flex flex-wrap items-center gap-2 border-t px-4 py-2.5">
          <span className="flex-1 text-xs text-muted-foreground">Rien n’est fait tant que tu n’as pas validé.</span>
          <Button size="sm" variant="ghost" className="h-7" disabled={!open} onClick={() => void decideActions(proposalId, actions, [])}>
            Refuser
          </Button>
          <Button size="sm" className="h-7" disabled={!open || chosen.length === 0} onClick={() => void decideActions(proposalId, actions, chosen)}>
            {status === "applying" ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Check className="mr-1 size-3.5" />}
            {chosen.length === actions.length ? (plural ? "Tout valider" : "Valider") : `Valider (${chosen.length})`}
          </Button>
        </div>
      )}
    </div>
  )
}
