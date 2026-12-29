// Briques de la conversation avec l'assistant, partagées par la page
// Assistant et le panneau latéral (même conversation, deux affichages).
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react"
import Link from "next/link"
import { AlertCircle, ArrowUp, Check, KeyRound, Loader2, MapPin, RotateCcw, Sparkles, Square, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Markdown } from "@/components/assistant/markdown"
import { AssistantWidget } from "@/components/assistant/widgets"
import type { AssistantStatus } from "@/app/actions/assistant"
import { retryLast, sendMessage, stopMessage, useAssistant, type Item, type PageContext, type Part } from "@/lib/assistant-store"
import { cn } from "@/lib/utils"
import { ClaudeLoginButton, ClaudeLoginProgress } from "@/components/assistant/claude-login"
import { NOT_LOGGED_IN, resetCliLogin } from "@/lib/cli-login"

export const SUGGESTIONS = [
  "Quoi de neuf ? Donne-moi les points importants.",
  "Qu’est-ce qui arrive dans les 30 prochains jours ?",
  "Quelles factures sont impayées ou en retard ?",
  "Où en suis-je par rapport au plafond micro et au seuil de TVA ?",
  "Ressors-moi la dernière facture envoyée.",
  "Montre-moi mon chiffre d’affaires mois par mois cette année.",
]

const TOOL_LABELS: Record<string, string> = {
  crm_overview: "Vue d’ensemble de l’activité",
  search_contacts: "Recherche dans les contacts",
  get_contact: "Lecture d’une fiche contact",
  list_invoices: "Consultation des factures",
  get_invoice: "Lecture d’une facture",
  list_quotes: "Consultation des devis",
  get_quote: "Lecture d’un devis",
  list_emails: "Consultation des e-mails",
  get_email: "Lecture d’un e-mail",
  fiscal_summary: "Suivi fiscal",
  query_database: "Recherche dans la base",
  paperless_search: "Recherche dans Paperless",
  paperless_get_document: "Lecture d’un document Paperless",
}

function ToolChip({ part }: { part: Extract<Part, { kind: "tool" }> }) {
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {part.done ? (
        part.error ? <AlertCircle className="size-3.5 text-amber-500" /> : <Check className="size-3.5" />
      ) : (
        <Loader2 className="size-3.5 animate-spin" />
      )}
      <span>{TOOL_LABELS[part.name] ?? part.name}</span>
    </div>
  )
}

export function ClaudeMark({ className }: { className?: string }) {
  return (
    <div className={cn("bg-primary text-primary-foreground flex size-7 shrink-0 items-center justify-center rounded-[8px]", className)}>
      <Sparkles className="size-4" />
    </div>
  )
}

/** Une fois reconnecté, le message qui avait échoué repart tout seul. */
function retryAfterLogin() {
  resetCliLogin()
  void retryLast()
}

function AssistantMessage({ item, last, compact, name }: { item: Extract<Item, { role: "assistant" }>; last: boolean; compact?: boolean; name: string }) {
  const streaming = item.status === "streaming"
  const loggedOut = item.status === "error" && !!item.error?.includes(NOT_LOGGED_IN)
  // Les outils consécutifs sont regroupés sur une même ligne discrète.
  const groups: (Part | Extract<Part, { kind: "tool" }>[])[] = []
  for (const p of item.parts) {
    const prev = groups[groups.length - 1]
    if (p.kind === "tool") {
      if (Array.isArray(prev)) prev.push(p)
      else groups.push([p])
    } else if (p.kind === "text" && !p.text.trim()) {
      continue
    } else {
      groups.push(p)
    }
  }
  const lastIsText = groups.length > 0 && !Array.isArray(groups[groups.length - 1]) && (groups[groups.length - 1] as Part).kind === "text"

  return (
    <div className={cn("flex gap-3", compact && "gap-0")}>
      {!compact && <ClaudeMark className="mt-0.5" />}
      <div className="min-w-0 flex-1 space-y-3 pt-0.5">
        {groups.map((g, i) =>
          Array.isArray(g) ? (
            <div key={i} className="flex flex-wrap gap-x-4 gap-y-1">
              {g.map((p) => (
                <ToolChip key={p.id} part={p} />
              ))}
            </div>
          ) : g.kind === "text" ? (
            <Markdown key={i} text={g.text} />
          ) : g.kind === "widget" ? (
            <AssistantWidget key={g.id} widget={g.widget} />
          ) : null
        )}
        {streaming && !lastIsText && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            {name} réfléchit…
          </div>
        )}
        {item.status === "cancelled" && <p className="text-xs text-muted-foreground">Réponse interrompue.</p>}
        {item.status === "error" && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            <AlertCircle className="size-4 shrink-0" />
            <span className="flex-1">{item.error}</span>
            {last && loggedOut && <ClaudeLoginButton label="Se reconnecter" className="h-7" />}
            {last && (
              <Button size="sm" variant="outline" className="h-7" onClick={() => void retryLast()}>
                <RotateCcw className="size-3.5 mr-1" />
                Réessayer
              </Button>
            )}
            {last && loggedOut && <ClaudeLoginProgress className="basis-full" onDone={retryAfterLogin} />}
          </div>
        )}
      </div>
    </div>
  )
}

/** Fil de la conversation. `compact` : version du panneau latéral. */
export function Messages({ items, compact, name = "Claude" }: { items: Item[]; compact?: boolean; name?: string }) {
  return (
    <div className={cn("@container space-y-7", compact && "space-y-5")}>
      {items.map((item, i) =>
        item.role === "user" ? (
          <div key={item.id} className="flex flex-col items-end gap-1">
            <div
              className={cn(
                "max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-muted px-4 py-2.5 text-[15px]",
                compact && "px-3.5 py-2 text-sm"
              )}
            >
              {item.text}
            </div>
            {item.page && (
              <div className="flex max-w-[85%] items-center gap-1 text-[11px] text-muted-foreground" title={item.page.path}>
                <MapPin className="size-3 shrink-0" />
                <span className="truncate">{item.page.label}</span>
              </div>
            )}
          </div>
        ) : (
          <AssistantMessage key={item.id} item={item} last={i === items.length - 1} compact={compact} name={name} />
        )
      )}
    </div>
  )
}

/** Carte « assistant non configuré », avec le lien vers les paramètres. */
export function SetupCard({ status, compact }: { status: AssistantStatus | null | undefined; compact?: boolean }) {
  // Claude Code installé mais pas connecté : on se connecte sans quitter la conversation.
  const canLogin = status?.mode === "claude-code" && !!status.cli?.installed
  return (
    <div className={cn("flex flex-wrap items-start gap-3 rounded-xl border bg-card p-4 text-sm", compact && "flex-col flex-nowrap")}>
      <KeyRound className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground", compact && "hidden")} />
      <div className="flex-1">
        {status?.mode === "api" ? (
          <>
            <p className="font-medium">Clé API Claude manquante</p>
            <p className="mt-0.5 text-muted-foreground">
              En mode clé API, l’assistant appelle directement l’API d’Anthropic : ajoute ta clé dans les paramètres.
            </p>
          </>
        ) : status?.mode === "antigravity" ? (
          <>
            <p className="font-medium">
              {status?.agy?.installed ? "Connecte Antigravity à ton compte Google" : "Installe Antigravity pour utiliser Gemini"}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              L’assistant passe par la CLI Antigravity de Google sur cet ordinateur, avec ton compte Google. Tout se fait en deux clics depuis
              les paramètres.
            </p>
          </>
        ) : (
          <>
            <p className="font-medium">
              {status?.cli?.installed ? "Connecte Claude Code à ton compte Claude" : "Installe Claude Code pour utiliser ton abonnement"}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              {status?.cli?.installed
                ? "L’assistant passe par Claude Code sur cet ordinateur, avec ton abonnement Pro ou Max. La connexion se fait sur le site d’Anthropic, dans ton navigateur."
                : "L’assistant passe par Claude Code sur cet ordinateur, avec ton abonnement Pro ou Max : rien à payer en plus. Tout se fait en deux clics depuis les paramètres."}
            </p>
          </>
        )}
      </div>
      {canLogin ? (
        <ClaudeLoginButton />
      ) : (
        <Button asChild size="sm">
          <Link href="/dashboard/settings?tab=assistant">Configurer</Link>
        </Button>
      )}
      {canLogin && <ClaudeLoginProgress className={compact ? "w-full" : "basis-full"} onDone={resetCliLogin} />}
    </div>
  )
}

export type ComposerHandle = { focus: () => void }

type ComposerProps = {
  disabled: boolean
  compact?: boolean
  /** Page ouverte, jointe au message tant que l'utilisateur ne la retire pas. */
  page?: PageContext | null
  placeholder?: string
  name?: string
}

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer({ disabled, compact, page, placeholder, name = "Claude" }, handle) {
  const { busy } = useAssistant()
  const [text, setText] = useState("")
  const [withPage, setWithPage] = useState(true)
  const ref = useRef<HTMLTextAreaElement>(null)
  useImperativeHandle(handle, () => ({ focus: () => ref.current?.focus() }), [])

  // La page jointe se réactive à chaque changement de page.
  useEffect(() => setWithPage(true), [page?.path])

  useEffect(() => {
    if (!busy) ref.current?.focus()
  }, [busy])

  const attached = page && withPage ? page : undefined

  function submit() {
    if (!text.trim() || busy || disabled) return
    void sendMessage(text, attached)
    setText("")
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      className="bg-card relative rounded-2xl border shadow-sm focus-within:ring-2 focus-within:ring-ring/30"
    >
      {page && (
        <div className="flex px-2.5 pt-2.5">
          <button
            type="button"
            onClick={() => setWithPage((v) => !v)}
            title={withPage ? `${name} sait que tu regardes cette page. Cliquer pour ne pas la joindre.` : "Joindre la page ouverte au message"}
            className={cn(
              "group flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] transition-colors",
              withPage ? "border-primary/25 bg-primary/8 text-foreground" : "border-dashed text-muted-foreground line-through decoration-muted-foreground/60"
            )}
          >
            <MapPin className={cn("size-3 shrink-0", withPage ? "text-primary" : "")} />
            <span className="truncate">{page.label}</span>
            {withPage && <X className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-60" />}
          </button>
        </div>
      )}
      <Textarea
        ref={ref}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          }
        }}
        rows={1}
        placeholder={disabled ? "Configure l’assistant dans les paramètres pour commencer" : placeholder ?? "Pose une question sur tes clients, devis, factures, e-mails…"}
        className={cn(
          "field-sizing-content max-h-48 min-h-[52px] resize-none border-0 bg-transparent py-3.5 pr-14 pl-4 shadow-none focus-visible:ring-0 dark:bg-transparent",
          compact && "max-h-40 min-h-[44px] py-3 text-sm",
          page && "pt-2"
        )}
      />
      <div className="absolute right-2.5 bottom-2.5">
        {busy ? (
          <Button type="button" size="icon" variant="secondary" className="size-8 rounded-full" onClick={() => void stopMessage()} title="Arrêter">
            <Square className="size-3.5 fill-current" />
          </Button>
        ) : (
          <Button type="submit" size="icon" className="size-8 rounded-full" disabled={!text.trim() || disabled} title="Envoyer (Entrée)">
            <ArrowUp className="size-4" />
          </Button>
        )}
      </div>
    </form>
  )
})
