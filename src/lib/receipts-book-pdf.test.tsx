// Rendu du livre des recettes en PDF (react-pdf, sous Node). Avec
// RECEIPTS_OUT=<fichier>, le PDF est écrit sur disque pour le regarder.
import { writeFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { renderReceiptsBookPdf } from "./receipts-book-pdf"
import type { ReceiptEntry } from "./receipts-book"

const base = { contactId: "c1", creditedNumber: null, title: "Site vitrine" }
const entries: ReceiptEntry[] = [
  { ...base, id: "1", paidAt: "2026-02-10T00:00:00.000Z", number: "FAC-2026-0001", type: "DEPOSIT", client: "Acme SAS", amount: 900, paymentMethod: "TRANSFER" },
  { ...base, id: "2", paidAt: "2026-05-02T00:00:00.000Z", number: "FAC-2026-0002", type: "STANDARD", client: "Léa Martin", amount: 1250.5, paymentMethod: null },
  { ...base, id: "3", paidAt: "2026-06-01T00:00:00.000Z", number: "AV-2026-0001", type: "CREDIT_NOTE", client: "Léa Martin", amount: -200, paymentMethod: "CHECK", creditedNumber: "FAC-2026-0002", title: null },
]

describe("livre des recettes PDF", () => {
  it("produit un PDF A4 paysage avec les encaissements", async () => {
    const bytes = await renderReceiptsBookPdf({
      year: 2026,
      entries,
      issuer: { name: "Jeanne Martin EI", email: "jeanne@exemple.fr", siret: "44306184100047", address: "8 rue de Londres", postalCode: "75009", city: "Paris" },
    })
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-")
    expect(bytes.length).toBeGreaterThan(2000)
    if (process.env.RECEIPTS_OUT) writeFileSync(process.env.RECEIPTS_OUT, bytes)
  })
})
