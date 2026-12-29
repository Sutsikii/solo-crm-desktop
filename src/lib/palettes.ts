// Palettes de couleurs de l'interface (Paramètres › Apparence). Chacune existe en
// clair et en sombre ; les couleurs sont dans src/palettes.css, sauf « Papier »
// (celle d'origine), dans globals.css.
export const PALETTES = [
  { value: "papier", label: "Papier" },
  { value: "cacao", label: "Cacao" },
  { value: "neutre", label: "Neutre" },
  { value: "nord", label: "Nord" },
  { value: "catppuccin", label: "Catppuccin" },
  { value: "tokyo", label: "Tokyo Night" },
] as const

export type Palette = (typeof PALETTES)[number]["value"]

export const DEFAULT_PALETTE: Palette = "papier"

/** Palette enregistrée, ou celle par défaut si la valeur est absente ou inconnue. */
export function parsePalette(value: string | null): Palette {
  return PALETTES.find((p) => p.value === value)?.value ?? DEFAULT_PALETTE
}
