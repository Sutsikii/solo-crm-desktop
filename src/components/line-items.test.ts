import { describe, expect, it } from "vitest"
import { emptyLine, withField, withProduct, type LineState } from "./line-items"

const line = (label: string, unitPrice = ""): LineState => ({ ...emptyLine(), label, unitPrice })
const products = [{ id: "p1", name: "Maintenance", price: "90" }]

describe("lignes de devis / facture", () => {
  it("reprend le nom et le prix du produit choisi sur la seule ligne concernée", () => {
    const out = withProduct([line("A"), line("B")], 1, "p1", products)
    expect(out[0].label).toBe("A")
    expect(out[1]).toMatchObject({ productId: "p1", label: "Maintenance", unitPrice: "90" })
  })

  it("garde le libellé et le prix quand on retire le produit", () => {
    const out = withProduct([line("Libre", "12")], 0, "", products)
    expect(out[0]).toMatchObject({ productId: "", label: "Libre", unitPrice: "12" })
  })

  it("modifie un champ d'une ligne", () => {
    expect(withField([line("A"), line("B")], 0, "quantity", "2,5")[0].quantity).toBe("2,5")
  })
})
