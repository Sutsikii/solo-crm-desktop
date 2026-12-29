import { describe, expect, it } from "vitest"
import { formatQuantity, lineTotal, linesTotal, parseQuantity, xmlQuantity } from "./quantity"

describe("quantités décimales", () => {
  it("lit la virgule comme le point", () => {
    expect(parseQuantity("0,5")).toBe(0.5)
    expect(parseQuantity("1.25")).toBe(1.25)
    expect(parseQuantity(" 2 ")).toBe(2)
    expect(parseQuantity(",5")).toBe(0.5)
    expect(parseQuantity(3)).toBe(3)
  })

  it("arrondit à 2 décimales", () => {
    expect(parseQuantity("0,333")).toBe(0.33)
    expect(parseQuantity("1,006")).toBe(1.01)
  })

  it("refuse le vide, le négatif, le nul et le texte", () => {
    for (const v of ["", "  ", "0", "0,00", "-1", "abc", "1,2,3", "1e3", null, undefined]) {
      expect(parseQuantity(v)).toBeNull()
    }
  })

  it("affiche à la française", () => {
    expect(formatQuantity(0.5)).toBe("0,5")
    expect(formatQuantity(2)).toBe("2")
    expect(formatQuantity(1.25)).toBe("1,25")
    expect(formatQuantity(1500)).toBe("1500")
    expect(formatQuantity("0.5")).toBe("0,5")
    expect(parseQuantity(formatQuantity(0.75))).toBe(0.75)
  })

  it("arrondit chaque ligne au centime avant la somme", () => {
    expect(lineTotal(450, 0.5)).toBe(225)
    expect(lineTotal("333.33", "0,25")).toBe(83.33)
    expect(linesTotal([{ unitPrice: 333.33, quantity: 0.25 }, { unitPrice: 333.33, quantity: 0.25 }])).toBe(166.66)
    expect(lineTotal(100, "abc")).toBe(0)
  })

  it("écrit la quantité Factur-X avec un point", () => {
    expect(xmlQuantity(0.5)).toBe("0.5")
    expect(xmlQuantity(2)).toBe("2")
  })
})
