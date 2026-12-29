import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { DEFAULT_PALETTE, PALETTES, parsePalette } from "./palettes"

const css = readFileSync(new URL("../palettes.css", import.meta.url), "utf8")

/** Couleurs `--p-*` du bloc d'une palette. */
function tokens(palette: string, dark: boolean) {
  const start = css.indexOf(`\n${dark ? ".dark" : ""}[data-palette="${palette}"] {`)
  if (start < 0) throw new Error(`Bloc manquant : ${palette} ${dark ? "sombre" : "clair"}`)
  const block = css.slice(start, css.indexOf("}", start))
  return Object.fromEntries([...block.matchAll(/--p-([a-z-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]))
}

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe("parsePalette", () => {
  it("garde une palette connue", () => expect(parsePalette("nord")).toBe("nord"))
  it("revient à celle d'origine sinon", () => {
    expect(parsePalette(null)).toBe(DEFAULT_PALETTE)
    expect(parsePalette("inconnue")).toBe(DEFAULT_PALETTE)
  })
})

const expected = Object.keys(tokens("cacao", false)).sort()
const cases = PALETTES.filter((p) => p.value !== DEFAULT_PALETTE).flatMap((p) => [
  { name: p.value, mode: "clair", dark: false },
  { name: p.value, mode: "sombre", dark: true },
])

describe.each(cases)("palette $name ($mode)", ({ name, dark }) => {
  const t = tokens(name, dark)
  const surfaces = ["page", "card", "raised", "sunken", "hover"]

  it("définit toutes les couleurs", () => expect(Object.keys(t).sort()).toEqual(expected))

  it("reste lisible", () => {
    const pairs: [string, string, number][] = [
      ...surfaces.map((s): [string, string, number] => ["text", s, 7]),
      ...surfaces.map((s): [string, string, number] => ["faint", s, 4.5]),
      ["muted", "frame", 7],
      ["on-accent", "accent", 4.5],
      ["accent", "page", 4.5],
      ["accent", "card", 4.5],
      ["link", "accent-soft", 4.5],
    ]
    const failures = pairs
      .map(([fg, bg, min]) => ({ pair: `${fg} / ${bg}`, ratio: contrast(t[fg], t[bg]), min }))
      .filter((p) => p.ratio < p.min)
      .map((p) => `${p.pair} : ${p.ratio.toFixed(2)} < ${p.min}`)
    expect(failures).toEqual([])
  })
})

/** Couleur Tailwind d'origine (oklch) en hexadécimal. */
const tailwind = readFileSync(new URL("../../node_modules/tailwindcss/theme.css", import.meta.url), "utf8")
function tailwindHex(name: string) {
  const m = tailwind.match(new RegExp(`--color-${name}: oklch\\(([\\d.]+)% ([\\d.]+) ([\\d.]+)\\)`))
  if (!m) throw new Error(`Couleur Tailwind inconnue : ${name}`)
  const [L, C, h] = [Number(m[1]) / 100, Number(m[2]), (Number(m[3]) * Math.PI) / 180]
  const [a, b] = [C * Math.cos(h), C * Math.sin(h)]
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const n = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * l - 3.3077115913 * n + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * n - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * n + 1.707614701 * s,
  ]
  const hex = linear.map((v) => {
    const c = Math.min(1, Math.max(0, v))
    const srgb = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
    return Math.round(srgb * 255).toString(16).padStart(2, "0")
  })
  return `#${hex.join("")}`
}

// Textes d'état (« En retard », « Aujourd'hui », « Rappel »…) : classes `dark:text-*-400`.
const STATUS = ["red", "orange", "amber", "green", "emerald", "sky", "blue", "purple", "rose", "violet", "indigo", "teal"]

describe.each(cases.filter((c) => c.dark))("couleurs d'état en sombre : $name", ({ name }) => {
  it("restent lisibles", () => {
    const t = tokens(name, true)
    const start = css.indexOf(`\n.dark[data-palette="${name}"] {`)
    const block = css.slice(start, css.indexOf("}", start))
    const failures = STATUS.flatMap((hue) => {
      const color = block.match(new RegExp(`--color-${hue}-400: (#[0-9a-f]{6});`))?.[1] ?? tailwindHex(`${hue}-400`)
      return ["page", "card"]
        .map((s) => ({ s, ratio: contrast(color, t[s]) }))
        .filter((r) => r.ratio < 4.5)
        .map((r) => `${hue}-400 / ${r.s} : ${r.ratio.toFixed(2)}`)
    })
    expect(failures).toEqual([])
  })
})
