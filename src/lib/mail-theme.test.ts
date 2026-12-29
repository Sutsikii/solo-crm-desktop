import { describe, expect, it } from "vitest"
import { contrastRatio, ensureContrast, mapColor, parseColor, type MailTheme, type Rgba } from "./mail-theme"

const WHITE: Rgba = [255, 255, 255, 1]
const BLACK: Rgba = [0, 0, 0, 1]
const LINK: Rgba = [0, 0, 238, 1]

// Carte et texte de quelques thèmes (Papier clair, Cacao sombre, Nord sombre)
const themes: Record<string, MailTheme> = {
  papierClair: { background: [255, 255, 255, 1], foreground: [36, 34, 31, 1] },
  cacaoSombre: { background: [34, 28, 24, 1], foreground: [236, 226, 214, 1] },
  nordSombre: { background: [46, 52, 64, 1], foreground: [229, 233, 240, 1] },
}

const close = (a: Rgba, b: Rgba, tolerance = 3) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tolerance)

describe("mapColor", () => {
  for (const [name, theme] of Object.entries(themes)) {
    it(`${name} : le blanc du mail devient le fond, le noir le texte`, () => {
      expect(close(mapColor(WHITE, theme, "background"), theme.background)).toBe(true)
      expect(close(mapColor(BLACK, theme, "text"), theme.foreground)).toBe(true)
    })

    it(`${name} : un lien bleu reste bleu et lisible sur le fond`, () => {
      const [r, g, b] = mapColor(LINK, theme, "text")
      expect(b).toBeGreaterThan(Math.max(r, g))
      expect(contrastRatio(ensureContrast(mapColor(LINK, theme, "text"), theme.background), theme.background)).toBeGreaterThanOrEqual(4.5)
    })
  }

  it("garde la transparence", () => {
    expect(mapColor([0, 0, 0, 0.2], themes.cacaoSombre, "background")[3]).toBe(0.2)
  })
})

describe("ensureContrast", () => {
  it("laisse un texte déjà lisible", () => {
    expect(ensureContrast(BLACK, WHITE)).toEqual(BLACK)
  })

  it("éclaircit un texte sombre posé sur un fond sombre", () => {
    const text = ensureContrast([60, 60, 60, 1], [30, 30, 30, 1])
    expect(contrastRatio(text, [30, 30, 30, 1])).toBeGreaterThanOrEqual(4.5)
  })

  it("fonce un texte clair posé sur un fond clair", () => {
    const text = ensureContrast(WHITE, [180, 200, 255, 1])
    expect(contrastRatio(text, [180, 200, 255, 1])).toBeGreaterThanOrEqual(4.5)
  })
})

describe("parseColor", () => {
  it("lit rgb() et rgba()", () => {
    expect(parseColor("rgb(1, 2, 3)")).toEqual([1, 2, 3, 1])
    expect(parseColor("rgba(1, 2, 3, 0.5)")).toEqual([1, 2, 3, 0.5])
    expect(parseColor("rgb(1 2 3 / 50%)")).toEqual([1, 2, 3, 0.5])
  })
})

describe("bouton coloré en sombre", () => {
  it("garde un texte blanc sur un bouton bleu", () => {
    const theme = themes.nordSombre
    const button = mapColor([26, 115, 232, 1], theme, "background")
    const text = ensureContrast(mapColor(WHITE, theme, "text"), button, true)
    expect(contrastRatio(text, button)).toBeGreaterThanOrEqual(4.5)
    expect(text[0] + text[1] + text[2]).toBeGreaterThan(button[0] + button[1] + button[2])
  })
})
