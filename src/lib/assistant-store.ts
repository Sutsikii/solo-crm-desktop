// État de la conversation avec l'assistant, gardé en mémoire tant que
// l'application est ouverte (on peut changer de page sans la perdre).
//
// Deux vues de la même conversation :
// - `api` : l'historique au format de l'API (blocs de réflexion compris), que
//   le backend complète à chaque tour ;
// - `items` : ce qui est affiché (texte, outils consultés, widgets), construit
//   au fil des événements `assistant-event` émis pendant la réponse.
import { useSyncExternalStore } from "react"
import { listen } from "@tauri-apps/api/event"
import { applyAssistantActions, assistantChat, assistantChatAgy, assistantChatCli, cancelAssistant, getAssistantStatus, type ApiMessage, type AssistantMode, type ProposedAction } from "@/app/actions/assistant"

export type Widget = { type: string; title?: string | null; [key: string]: unknown }

export type Part =
  | { kind: "text"; text: string }
  | { kind: "tool"; id: string; name: string; done: boolean; error?: string }
  | { kind: "widget"; id: string; widget: Widget }

export type Item =
  | { role: "user"; id: string; text: string; page?: PageContext }
  | { role: "assistant"; id: string; parts: Part[]; status: "streaming" | "done" | "cancelled" | "error"; error?: string }

/** Page de l'application ouverte quand le message a été envoyé (panneau latéral). */
export type PageContext = { path: string; label: string }

/** Préfixe le message avec la page ouverte, pour que « ce client », « cette facture »… aient un sens. */
function withPage(text: string, page?: PageContext) {
  if (!page) return text
  const clean = (v: string) => v.replace(/[<>"]/g, "")
  return `<page_ouverte chemin="${clean(page.path)}">${clean(page.label)}</page_ouverte>\n\n${text}`
}

/** Décision de l'utilisateur sur une carte d'actions proposées. */
export type ActionDecision = {
  status: "applying" | "applied" | "refused" | "error"
  /** Indices des actions cochées au moment de valider. */
  chosen: number[]
  error?: string
}

type State = {
  /** Mode de la conversation en cours (fixé au premier message). */
  mode: AssistantMode | null
  /** Historique au format de l'API (mode api). */
  api: ApiMessage[]
  /** Session Claude Code ou conversation Antigravity à reprendre. */
  sessionId: string | null
  items: Item[]
  busy: boolean
  /** Décisions par carte (proposalId). */
  decisions: Record<string, ActionDecision>
  /** Décisions à transmettre à l'assistant avec le prochain message. */
  pendingNotes: string[]
}

let state: State = { mode: null, api: [], sessionId: null, items: [], busy: false, decisions: {}, pendingNotes: [] }
const listeners = new Set<() => void>()

function set(next: Partial<State>) {
  state = { ...state, ...next }
  listeners.forEach((l) => l())
}

function updateItem(id: string, fn: (item: Extract<Item, { role: "assistant" }>) => Extract<Item, { role: "assistant" }>) {
  set({ items: state.items.map((it) => (it.id === id && it.role === "assistant" ? fn(it) : it)) })
}

export function useAssistant() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state
  )
}

type AssistantEvent =
  | { turn: string; kind: "text_start" }
  | { turn: string; kind: "text"; text: string }
  | { turn: string; kind: "tool"; id: string; name: string }
  | { turn: string; kind: "tool_done"; id: string; error?: string }
  | { turn: string; kind: "widget"; id: string; widget: Widget }

function applyEvent(ev: AssistantEvent) {
  updateItem(ev.turn, (item) => {
    const parts = [...item.parts]
    const last = parts[parts.length - 1]
    switch (ev.kind) {
      case "text_start":
        if (!last || last.kind !== "text") parts.push({ kind: "text", text: "" })
        break
      case "text":
        if (last && last.kind === "text") parts[parts.length - 1] = { ...last, text: last.text + ev.text }
        else parts.push({ kind: "text", text: ev.text })
        break
      case "tool":
        if (ev.name !== "show_widget" && ev.name !== "propose_actions") parts.push({ kind: "tool", id: ev.id, name: ev.name, done: false })
        break
      case "tool_done": {
        const i = parts.findIndex((p) => p.kind === "tool" && p.id === ev.id)
        if (i >= 0) parts[i] = { ...(parts[i] as Extract<Part, { kind: "tool" }>), done: true, error: ev.error }
        break
      }
      case "widget":
        parts.push({ kind: "widget", id: ev.id, widget: ev.widget })
        break
    }
    return { ...item, parts }
  })
}

let unlisten: Promise<() => void> | null = null
function ensureListener() {
  unlisten ??= listen<AssistantEvent>("assistant-event", (e) => applyEvent(e.payload))
}

let counter = 0
const newId = () => `${Date.now().toString(36)}-${(counter++).toString(36)}`

export async function sendMessage(text: string, page?: PageContext) {
  const content = text.trim()
  if (!content || state.busy) return
  ensureListener()
  await unlisten
  set({ busy: true })
  // Le mode a pu changer dans les paramètres : on repart alors d'une conversation vierge.
  let mode: AssistantMode
  try {
    mode = (await getAssistantStatus()).mode
  } catch {
    mode = state.mode ?? "claude-code"
  }
  if (state.mode && state.mode !== mode) set({ api: [], sessionId: null, items: [] })
  const turn = newId()
  const before = state.api
  const notes = state.pendingNotes
  const prompt = withDecisions(withPage(content, page), notes)
  set({ pendingNotes: [] })
  const api: ApiMessage[] = [...before, { role: "user", content: prompt }]
  set({
    mode,
    items: [
      ...state.items,
      { role: "user", id: newId(), text: content, page },
      { role: "assistant", id: turn, parts: [], status: "streaming" },
    ],
  })
  try {
    let stopReason: string
    if (mode === "api") {
      const result = await assistantChat(turn, api)
      set({ api: result.messages })
      stopReason = result.stopReason
    } else {
      const chat = mode === "antigravity" ? assistantChatAgy : assistantChatCli
      const result = await chat(turn, prompt, state.sessionId)
      set({ sessionId: result.sessionId })
      stopReason = result.stopReason
    }
    updateItem(turn, (item) => ({ ...item, status: stopReason === "cancelled" ? "cancelled" : "done" }))
  } catch (e) {
    // L'historique de l'API reste celui d'avant ce message : on peut réessayer.
    set({ api: before, pendingNotes: [...notes, ...state.pendingNotes] })
    updateItem(turn, (item) => ({ ...item, status: "error", error: e instanceof Error ? e.message : String(e) }))
  } finally {
    set({ busy: false })
  }
}

/** Renvoie le dernier message après une erreur. */
export async function retryLast() {
  if (state.busy) return
  const items = state.items
  const last = items[items.length - 1]
  const user = items[items.length - 2]
  if (last?.role !== "assistant" || last.status !== "error" || user?.role !== "user") return
  set({ items: items.slice(0, -2) })
  await sendMessage(user.text, user.page)
}

export async function stopMessage() {
  if (state.busy) await cancelAssistant()
}

export function resetConversation() {
  if (state.busy) return
  set({ mode: null, api: [], sessionId: null, items: [], decisions: {}, pendingNotes: [] })
}

// ── Actions proposées (outil propose_actions) ───────────────────────────────

/** Ajoute en tête du message les décisions prises depuis le message précédent. */
function withDecisions(text: string, notes: string[]) {
  if (!notes.length) return text
  return `<decisions_actions>\n${notes.join("\n")}\n</decisions_actions>\n\n${text}`
}

/** « 2027-02-01 » → « 1er février 2027 ». */
function frDay(iso?: string | null) {
  if (!iso) return ""
  const text = new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })
  return text.replace(/^1 /, "1er ")
}

/** Résumé d'une action en une ligne (carte et note transmise à l'assistant). */
export function describeAction(a: ProposedAction, statusLabel: (s?: string | null) => string = (s) => s ?? "") {
  switch (a.type) {
    case "reminder":
      return `Rappel « ${a.title} » le ${frDay(a.date)}`
    case "task":
      return `Tâche « ${a.title} » pour ${a.contactName}${a.dueDate ? `, pour le ${frDay(a.dueDate)}` : ""}`
    case "note":
      return `Note sur la fiche de ${a.contactName}`
    case "contact_status":
      return `${a.contactName} : ${statusLabel(a.fromStatus)} → ${statusLabel(a.status)}`
    case "task_done":
      return `Tâche « ${a.title} » marquée faite (${a.contactName})`
  }
}

/** Valide les actions cochées (`chosen`) ou refuse toute la carte (`chosen` vide). */
export async function decideActions(proposalId: string, actions: ProposedAction[], chosen: number[]) {
  const current = state.decisions[proposalId]
  if (current && current.status !== "error") return
  const setDecision = (d: ActionDecision) => set({ decisions: { ...state.decisions, [proposalId]: d } })
  const lines = (idx: number[]) => idx.map((i) => `- ${describeAction(actions[i])}`)
  const skipped = actions.map((_, i) => i).filter((i) => !chosen.includes(i))
  if (!chosen.length) {
    setDecision({ status: "refused", chosen })
    set({ pendingNotes: [...state.pendingNotes, "L'utilisateur a refusé ces actions, rien n'a été fait :", ...lines(skipped)] })
    return
  }
  setDecision({ status: "applying", chosen })
  try {
    await applyAssistantActions(chosen.map((i) => actions[i]))
    setDecision({ status: "applied", chosen })
    const notes = ["L'utilisateur a validé ces actions, elles sont faites :", ...lines(chosen)]
    if (skipped.length) notes.push("Il a écarté celles-ci, non faites :", ...lines(skipped))
    set({ pendingNotes: [...state.pendingNotes, ...notes] })
  } catch (e) {
    setDecision({ status: "error", chosen, error: e instanceof Error ? e.message : String(e) })
  }
}
