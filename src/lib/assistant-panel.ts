// Panneau latéral de l'assistant : ouvert ou fermé, et sa largeur, gardés
// d'une session à l'autre.
import { useSyncExternalStore } from "react"

const OPEN_KEY = "assistant-panel-open"
const WIDTH_KEY = "assistant-panel-width"
export const PANEL_MIN = 340
export const PANEL_MAX = 720
const PANEL_DEFAULT = 420

const clamp = (w: number) => Math.min(PANEL_MAX, Math.max(PANEL_MIN, Math.round(w)))

function read(): { open: boolean; width: number } {
  try {
    const width = Number(localStorage.getItem(WIDTH_KEY))
    return { open: localStorage.getItem(OPEN_KEY) === "1", width: width ? clamp(width) : PANEL_DEFAULT }
  } catch {
    return { open: false, width: PANEL_DEFAULT }
  }
}

let state = read()
const listeners = new Set<() => void>()

function set(next: Partial<typeof state>) {
  state = { ...state, ...next }
  try {
    localStorage.setItem(OPEN_KEY, state.open ? "1" : "0")
    localStorage.setItem(WIDTH_KEY, String(state.width))
  } catch {
    // Stockage indisponible : l'état reste valable jusqu'à la fermeture.
  }
  listeners.forEach((l) => l())
}

export function useAssistantPanel() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state
  )
}

export const setAssistantPanelOpen = (open: boolean) => set({ open })
export const toggleAssistantPanel = () => set({ open: !state.open })
export const setAssistantPanelWidth = (width: number) => set({ width: clamp(width) })
