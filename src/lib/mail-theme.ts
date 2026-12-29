// Accorde un mail HTML reçu ou envoyé aux couleurs du thème (palette, clair ou
// sombre). Les mails sont écrits pour une page blanche : on garde leur mise en
// forme, mais chaque couleur est replacée sur l'échelle du thème. Le blanc du
// « papier » devient le fond de la carte, le noir de l'« encre » son texte, et les
// couleurs vives gardent leur teinte avec une clarté transposée (calcul en OKLCH).
// Le texte garde au moins un contraste de 4,5:1 avec le fond sur lequel il est posé.

export type Rgba = [r: number, g: number, b: number, a: number]

export type MailTheme = { background: Rgba; foreground: Rgba }

type Oklch = [l: number, c: number, h: number]

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

function rgbToOklch([r, g, b]: Rgba): Oklch {
  const [lr, lg, lb] = [r, g, b].map((c) => toLinear(c / 255))
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [L, Math.hypot(A, B), Math.atan2(B, A)]
}

/** OKLCH → sRGB linéaire, sans écrêtage. */
function oklchToLinear([L, C, h]: Oklch): [number, number, number] {
  const A = C * Math.cos(h)
  const B = C * Math.sin(h)
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

const inGamut = (c: number[]) => c.every((v) => v >= -1e-4 && v <= 1 + 1e-4)

/** OKLCH → sRGB, en réduisant la chroma si la couleur sort du gamut. */
function oklchToRgb([L, C, h]: Oklch, alpha: number): Rgba {
  const lightness = Math.min(1, Math.max(0, L))
  let lin = oklchToLinear([lightness, C, h])
  if (!inGamut(lin)) {
    let lo = 0
    let hi = C
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2
      if (inGamut(oklchToLinear([lightness, mid, h]))) lo = mid
      else hi = mid
    }
    lin = oklchToLinear([lightness, lo, h])
  }
  const [r, g, b] = lin.map((c) => Math.round(fromLinear(Math.min(1, Math.max(0, c))) * 255))
  return [r, g, b, alpha]
}

function luminance([r, g, b]: Rgba) {
  const [lr, lg, lb] = [r, g, b].map((c) => toLinear(c / 255))
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}

export function contrastRatio(a: Rgba, b: Rgba) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const isDark = (theme: MailTheme) => rgbToOklch(theme.background)[0] < 0.5

/**
 * Transpose une couleur du mail (pensée pour une page blanche) sur l'échelle du
 * thème : blanc → fond, noir → texte. Les gris prennent la teinte du thème. Les
 * couleurs vives restent telles quelles en clair ; en sombre, elles gardent leur
 * teinte avec une clarté inversée, et `kind` atténue la chroma des fonds.
 */
export function mapColor(color: Rgba, theme: MailTheme, kind: "text" | "background"): Rgba {
  const [L, C, h] = rgbToOklch(color)
  const bg = rgbToOklch(theme.background)
  const fg = rgbToOklch(theme.foreground)
  const t = Math.min(1, Math.max(0, 1 - L)) // 0 = papier, 1 = encre
  const lightness = bg[0] + t * (fg[0] - bg[0])

  // Gris : mélange des deux couleurs du thème (en OKLab), qui en garde la teinte
  if (C < 0.03) {
    const [ba, bb] = [bg[1] * Math.cos(bg[2]), bg[1] * Math.sin(bg[2])]
    const [fa, fb] = [fg[1] * Math.cos(fg[2]), fg[1] * Math.sin(fg[2])]
    const a = ba + t * (fa - ba)
    const b = bb + t * (fb - bb)
    return oklchToRgb([lightness, Math.hypot(a, b), Math.atan2(b, a)], color[3])
  }
  // Thème clair : les couleurs vives du mail restent celles de l'expéditeur
  if (!isDark(theme)) return color
  // Les fonds colorés restent assez sombres pour garder un texte clair lisible dessus
  if (kind === "background") return oklchToRgb([Math.min(lightness, 0.5), C * 0.65, h], color[3])
  return oklchToRgb([lightness, C, h], color[3])
}

/**
 * Rend un texte lisible sur `background` (contraste ≥ `min`) en ne changeant que sa
 * clarté. `lighter` dit si, dans le mail d'origine, le texte était plus clair que son
 * fond (texte blanc sur un bouton) : on essaie d'abord ce sens-là, puis l'autre.
 */
export function ensureContrast(text: Rgba, background: Rgba, lighter?: boolean, min = 4.5): Rgba {
  if (contrastRatio(text, background) >= min) return text
  const [, C, h] = rgbToOklch(text)
  const bgL = rgbToOklch(background)[0]
  const roomUp = contrastRatio(WHITE, background) >= min
  const roomDown = contrastRatio(BLACK, background) >= min
  const up = lighter === undefined ? bgL < 0.6 : lighter
  const goUp = up ? roomUp || !roomDown : !roomDown
  let lo = bgL
  let hi = goUp ? 1 : 0
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2
    if (contrastRatio(oklchToRgb([mid, C, h], 1), background) >= min) hi = mid
    else lo = mid
  }
  return oklchToRgb([hi, C, h], text[3])
}

const WHITE: Rgba = [255, 255, 255, 1]
const BLACK: Rgba = [0, 0, 0, 1]

export function formatRgba([r, g, b, a]: Rgba) {
  return a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`
}

const RGB = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/

const parseCache = new Map<string, Rgba | null>()
let parseCtx: CanvasRenderingContext2D | null | undefined

/** Couleur CSS calculée → RGBA. Les notations autres que rgb() passent par un canvas. */
export function parseColor(value: string): Rgba | null {
  const m = RGB.exec(value.trim())
  if (m) {
    const alpha = m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1)
    return [Number(m[1]), Number(m[2]), Number(m[3]), alpha]
  }
  if (parseCache.has(value)) return parseCache.get(value)!
  if (parseCtx === undefined) {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 1
    parseCtx = canvas.getContext("2d", { willReadFrequently: true })
  }
  let result: Rgba | null = null
  if (parseCtx) {
    parseCtx.clearRect(0, 0, 1, 1)
    parseCtx.fillStyle = "#000"
    parseCtx.fillStyle = value
    parseCtx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = parseCtx.getImageData(0, 0, 1, 1).data
    result = [r, g, b, a / 255]
  }
  parseCache.set(value, result)
  return result
}

type Original = { color: string; background: string; borders: string[] }

const SIDES = ["top", "right", "bottom", "left"] as const
/** Couleurs d'origine de chaque élément, pour pouvoir changer de thème sans recharger. */
const originals = new WeakMap<Element, Original>()

function readOriginal(el: Element, view: Window): Original {
  const known = originals.get(el)
  if (known) return known
  const cs = view.getComputedStyle(el)
  const original = {
    color: cs.color,
    background: cs.backgroundColor,
    borders: SIDES.map((side) =>
      parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0 ? cs.getPropertyValue(`border-${side}-color`) : ""
    ),
  }
  originals.set(el, original)
  return original
}

/**
 * Applique le thème à un document de mail déjà chargé (iframe same-origin).
 * Peut être rappelé après un changement de thème : les couleurs d'origine sont gardées.
 */
export function applyMailTheme(doc: Document, theme: MailTheme) {
  const view = doc.defaultView
  const root = doc.body
  if (!view || !root) return

  // Lecture de toutes les couleurs d'origine avant la moindre écriture
  const elements = [root, ...Array.from(root.querySelectorAll("*"))]
  for (const el of elements) readOriginal(el, view)

  const page = theme.background
  doc.documentElement.style.setProperty("background-color", formatRgba(page), "important")
  doc.documentElement.style.setProperty("color-scheme", isDark(theme) ? "dark" : "light")

  const visit = (el: Element, behind: Rgba, behindOriginal: Rgba) => {
    const original = originals.get(el)
    if (!original) return
    const style = (el as HTMLElement).style
    if (!style) return

    let surface = behind
    let surfaceOriginal = behindOriginal
    const bg = parseColor(original.background)
    if (bg && bg[3] > 0) {
      const mapped = mapColor(bg, theme, "background")
      style.setProperty("background-color", formatRgba(mapped), "important")
      if (bg[3] >= 0.5) {
        surface = [mapped[0], mapped[1], mapped[2], 1]
        surfaceOriginal = bg
      }
    }

    const fg = parseColor(original.color)
    if (fg) {
      const lighter = luminance(fg) > luminance(surfaceOriginal)
      const mapped = ensureContrast(mapColor(fg, theme, "text"), surface, lighter)
      style.setProperty("color", formatRgba(mapped), "important")
    }

    original.borders.forEach((value, i) => {
      const border = value && parseColor(value)
      if (border) style.setProperty(`border-${SIDES[i]}-color`, formatRgba(mapColor(border, theme, "background")), "important")
    })

    for (const child of Array.from(el.children)) visit(child, surface, surfaceOriginal)
  }
  visit(root, page, WHITE)
}

/** Couleurs du thème lues sur un élément de l'application (fond et texte calculés). */
export function readMailTheme(el: Element): MailTheme | null {
  const cs = getComputedStyle(el)
  const background = parseColor(cs.backgroundColor)
  const foreground = parseColor(cs.color)
  if (!background || !foreground || background[3] === 0) return null
  return { background: [background[0], background[1], background[2], 1], foreground }
}
