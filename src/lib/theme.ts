// Thème de l'interface : le mode (clair, sombre ou celui de Windows) et la palette de
// couleurs. Les choix sont gardés dans le stockage local de la fenêtre ; sur <html>,
// la classe `dark` active les variables sombres et `data-palette` choisit la palette
// (globals.css et palettes.css).
import { useSyncExternalStore } from "react"
import { parsePalette, type Palette } from "@/lib/palettes"

export type ThemePreference = "light" | "dark" | "system"

const STORAGE_KEY = "solo-crm.theme"
const PALETTE_KEY = "solo-crm.palette"
const media = window.matchMedia("(prefers-color-scheme: dark)")
const listeners = new Set<() => void>()

export function getThemePreference(): ThemePreference {
  const v = localStorage.getItem(STORAGE_KEY)
  return v === "light" || v === "dark" ? v : "system"
}

export function getPalette(): Palette {
  return parsePalette(localStorage.getItem(PALETTE_KEY))
}

function resolved(): "light" | "dark" {
  const pref = getThemePreference()
  return pref === "system" ? (media.matches ? "dark" : "light") : pref
}

function apply() {
  const theme = resolved()
  document.documentElement.classList.toggle("dark", theme === "dark")
  document.documentElement.style.colorScheme = theme
  document.documentElement.dataset.palette = getPalette()
  listeners.forEach((l) => l())
}

export function setThemePreference(pref: ThemePreference) {
  localStorage.setItem(STORAGE_KEY, pref)
  apply()
}

export function setPalette(palette: Palette) {
  localStorage.setItem(PALETTE_KEY, palette)
  apply()
}

/** À appeler une fois avant le premier rendu. */
export function initTheme() {
  apply()
  media.addEventListener("change", () => {
    if (getThemePreference() === "system") apply()
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useThemePreference() {
  return useSyncExternalStore(subscribe, getThemePreference)
}

export function usePalette() {
  return useSyncExternalStore(subscribe, getPalette)
}

/** Thème effectivement affiché (« Système » résolu). */
export function useResolvedTheme() {
  return useSyncExternalStore(subscribe, resolved)
}
