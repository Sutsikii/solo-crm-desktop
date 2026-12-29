// Assistant accessible depuis n'importe quelle page : un bouton en haut à
// droite ouvre un panneau ancré à droite de l'application. La conversation est
// la même que sur la page Assistant, et elle reste ouverte quand on navigue.
// Raccourci : Ctrl+J.
import { useCallback, useEffect, useRef, useState } from "react"
import { useLocation } from "react-router"
import Link from "next/link"
import { Maximize2, Sparkles, SquarePen, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { ClaudeMark, Composer, Messages, SetupCard, SUGGESTIONS, type ComposerHandle } from "@/components/assistant/chat"
import { assistantName, getAssistantStatus } from "@/app/actions/assistant"
import { resetConversation, sendMessage, useAssistant, type PageContext } from "@/lib/assistant-store"
import { setAssistantPanelOpen, setAssistantPanelWidth, toggleAssistantPanel, useAssistantPanel } from "@/lib/assistant-panel"
import { usePageData } from "@/lib/data"
import { shortcutLabel } from "@/lib/platform"
import { cn } from "@/lib/utils"

const SHORTCUT = "j"

/** Fil d'Ariane de la page ouverte (« Contacts › Jean Dupont »), lu dans son en-tête. */
function readBreadcrumb(): string {
  const items = Array.from(document.querySelectorAll('[data-slot="sidebar-inset"] [data-slot="breadcrumb-item"]'))
    .map((el) => el.textContent?.replace(/\s+/g, " ").trim() ?? "")
    .filter(Boolean)
  if (items.length > 1 && items[0] === "Tableau de bord") items.shift()
  return items.join(" › ")
}

/** Page ouverte, suivie au fil de la navigation et du chargement des données. */
function usePageContext(): PageContext | null {
  const location = useLocation()
  const path = location.pathname + location.search
  const [label, setLabel] = useState("")

  useEffect(() => {
    let frame = 0
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setLabel(readBreadcrumb()))
    }
    update()
    const root = document.querySelector('[data-slot="sidebar-wrapper"]')
    const observer = new MutationObserver((records) => {
      // Les réponses qui s'affichent dans le panneau ne changent pas la page.
      if (records.some((r) => !(r.target instanceof Node && r.target.parentElement?.closest("[data-assistant-panel]")))) update()
    })
    if (root) observer.observe(root, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [path])

  return label ? { path, label } : null
}

/** Suggestions adaptées à la page ouverte. */
function suggestionsFor(path: string): string[] {
  if (/\/contacts\/[^/]+\/invoices\//.test(path))
    return ["Résume-moi cette facture.", "Cette facture est-elle payée ? Sinon, depuis combien de temps ?", "Quelles autres factures pour ce client ?"]
  if (/\/contacts\/[^/]+\/quotes\//.test(path))
    return ["Résume-moi ce devis.", "Où en est ce devis ? A-t-il été facturé ?", "Compare ce devis aux précédents pour ce client."]
  if (/\/contacts\/[^/?]+$/.test(path) && !/\/contacts\/(companies|individuals)$/.test(path))
    return ["Fais-moi le point sur ce contact.", "Quels ont été nos derniers échanges ?", "Combien m’a-t-il rapporté cette année ?"]
  if (path.includes("/administratif/fiscal"))
    return ["Où en suis-je par rapport au plafond micro et au seuil de TVA ?", "Combien vais-je déclarer à l’URSSAF ce trimestre ?", SUGGESTIONS[5]]
  if (path.includes("/administratif/invoices")) return [SUGGESTIONS[2], "Quel est mon meilleur client cette année ?", SUGGESTIONS[4]]
  if (path.includes("/administratif/devis")) return ["Quels devis attendent une réponse ?", "Quels devis acceptés ne sont pas encore facturés ?", SUGGESTIONS[1]]
  if (path.includes("/calendar")) return [SUGGESTIONS[1], "Qu’est-ce que j’ai cette semaine ?", SUGGESTIONS[0]]
  return [SUGGESTIONS[0], SUGGESTIONS[1], SUGGESTIONS[2]]
}

function ResizeHandle({ width, onResizing }: { width: number; onResizing: (v: boolean) => void }) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      title="Glisser pour redimensionner"
      className="group absolute inset-y-8 left-0 z-10 hidden w-2.5 cursor-col-resize md:block"
      onPointerDown={(e) => {
        e.preventDefault()
        const startX = e.clientX
        const startW = width
        onResizing(true)
        document.body.style.cursor = "col-resize"
        document.body.style.userSelect = "none"
        const move = (ev: PointerEvent) => setAssistantPanelWidth(startW + (startX - ev.clientX))
        const up = () => {
          onResizing(false)
          document.body.style.cursor = ""
          document.body.style.userSelect = ""
          window.removeEventListener("pointermove", move)
          window.removeEventListener("pointerup", up)
        }
        window.addEventListener("pointermove", move)
        window.addEventListener("pointerup", up)
      }}
      onDoubleClick={() => setAssistantPanelWidth(420)}
    >
      <div className="mx-auto h-full w-[3px] rounded-full bg-transparent transition-colors group-hover:bg-primary/30" />
    </div>
  )
}

function Launcher({ unread, busy }: { unread: boolean; busy: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-assistant-launcher
          onClick={() => setAssistantPanelOpen(true)}
          aria-label="Ouvrir l’assistant"
          className={cn(
            "group fixed top-6 right-[22px] z-30 flex size-9 items-center justify-center rounded-full",
            "bg-card text-primary border shadow-[0_1px_2px_rgb(60_50_30/0.06),0_8px_20px_-10px_rgb(60_50_30/0.25)]",
            "transition-all hover:scale-105 hover:bg-primary hover:text-primary-foreground hover:shadow-[0_8px_24px_-8px_var(--color-primary)]",
            "group-has-data-[collapsible=icon]/sidebar-wrapper:top-4 max-md:top-3.5 max-md:right-3"
          )}
        >
          <Sparkles className={cn("size-[18px] transition-transform group-hover:rotate-12", busy && "animate-pulse")} />
          {(unread || busy) && (
            <span className="absolute -top-0.5 -right-0.5 flex size-2.5">
              {busy && <span className="bg-primary absolute inline-flex size-full animate-ping rounded-full opacity-60" />}
              <span className="bg-primary ring-card relative inline-flex size-2.5 rounded-full ring-2" />
            </span>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="left">
        Assistant <span className="ml-1 opacity-60">{shortcutLabel("J")}</span>
      </TooltipContent>
    </Tooltip>
  )
}

export function AssistantPanel() {
  const { open, width } = useAssistantPanel()
  const { items, busy } = useAssistant()
  const location = useLocation()
  const onAssistantPage = location.pathname.startsWith("/dashboard/assistant")
  const visible = open && !onAssistantPage
  const page = usePageContext()
  const status = usePageData(() => getAssistantStatus(), [visible])
  const configured = status?.configured ?? true
  const name = assistantName(status?.mode)
  const [resizing, setResizing] = useState(false)
  const composer = useRef<ComposerHandle>(null)

  // Pastille « nouvelle réponse » quand Claude termine alors que le panneau est fermé.
  const [unread, setUnread] = useState(false)
  const wasBusy = useRef(busy)
  useEffect(() => {
    if (wasBusy.current && !busy && !visible) setUnread(true)
    wasBusy.current = busy
  }, [busy, visible])
  useEffect(() => {
    if (visible) setUnread(false)
  }, [visible])

  // Ctrl+J ouvre ou ferme le panneau (sur la page Assistant, le champ est déjà là).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === SHORTCUT) {
        if (onAssistantPage) return
        e.preventDefault()
        toggleAssistantPanel()
      } else if (e.key === "Escape" && visible && document.activeElement?.closest("[data-assistant-panel]")) {
        setAssistantPanelOpen(false)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onAssistantPage, visible])

  useEffect(() => {
    if (visible) setTimeout(() => composer.current?.focus(), 220)
  }, [visible])

  // Suit la réponse en cours tant qu'on est en bas du fil.
  const scroller = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  const onScroll = useCallback(() => {
    const el = scroller.current
    if (el) nearBottom.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 120
  }, [])
  useEffect(() => {
    const el = scroller.current
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight
  }, [items, visible])

  const suggestions = suggestionsFor(location.pathname)

  return (
    <>
      {!visible && !onAssistantPage && <Launcher unread={unread} busy={busy} />}
      <aside
        data-assistant-panel
        aria-hidden={!visible}
        inert={!visible}
        style={{ width: visible ? width : 0 }}
        className={cn(
          "relative shrink-0 self-start overflow-x-clip",
          "md:sticky md:top-0 md:h-svh",
          "max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:w-full! max-md:max-w-md",
          !visible && "max-md:hidden",
          !resizing && "transition-[width] duration-200 ease-out"
        )}
      >
        {visible && <ResizeHandle width={width} onResizing={setResizing} />}
        <div className="absolute inset-y-0 left-0 max-md:w-full! md:py-2.5 md:pr-2.5" style={{ width }}>
          <div
            className={cn(
              "bg-background flex h-full flex-col overflow-hidden md:rounded-[1.25rem] md:border md:border-black/[0.06] dark:md:border-white/[0.06]",
              "shadow-[0_1px_2px_rgb(60_50_30/0.04),0_12px_32px_-16px_rgb(60_50_30/0.10)] max-md:border-l",
              "transition-[opacity,transform] duration-200",
              visible ? "translate-x-0 opacity-100" : "translate-x-4 opacity-0"
            )}
          >
            <header className="flex h-14 shrink-0 items-center gap-2.5 border-b px-4">
              <ClaudeMark className="size-6 rounded-[7px] [&_svg]:size-3.5" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium leading-tight">{name}</div>
                <div className="text-[11px] leading-tight text-muted-foreground">{busy ? "En train de répondre…" : "Assistant du CRM, en lecture seule"}</div>
              </div>
              {items.length > 0 && (
                <Button variant="ghost" size="icon" className="size-8" title="Nouvelle conversation" onClick={resetConversation} disabled={busy}>
                  <SquarePen className="size-4" />
                </Button>
              )}
              <Button asChild variant="ghost" size="icon" className="size-8" title="Ouvrir en plein écran">
                <Link href="/dashboard/assistant">
                  <Maximize2 className="size-4" />
                </Link>
              </Button>
              <Button variant="ghost" size="icon" className="size-8" title="Fermer (Échap)" onClick={() => setAssistantPanelOpen(false)}>
                <X className="size-4" />
              </Button>
            </header>

            <div ref={scroller} onScroll={onScroll} className="assistant-panel-compact min-h-0 flex-1 overflow-y-auto px-4 py-5">
              {items.length === 0 ? (
                <div className="flex min-h-full flex-col justify-end gap-4 pb-1">
                  <div>
                    <h2 className="text-[22px] font-light tracking-tight">Que veux-tu savoir ?</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Pose ta question sans quitter la page : {name} sait ce que tu regardes et peut afficher factures, fiches et
                      graphiques ici.
                    </p>
                  </div>
                  {!configured ? (
                    <SetupCard status={status} compact />
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {suggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => void sendMessage(s, page ?? undefined)}
                          className="rounded-xl border bg-card px-3 py-2.5 text-left text-[13px] transition-colors hover:bg-muted/60"
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <Messages items={items} compact name={name} />
              )}
            </div>

            <div className="shrink-0 px-3 pb-3">
              <Composer ref={composer} disabled={!configured} compact page={page} placeholder={`Demande à ${name}…`} name={name} />
            </div>
          </div>
        </div>
      </aside>
    </>
  )
}
