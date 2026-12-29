// Dépenses : totaux, exports et import. Avec EXPENSES_OUT=<fichier>, le PDF du
// registre est écrit sur disque pour le regarder.
import { readFileSync, writeFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { renderExpenseBookPdf } from "./expense-book-pdf"
import {
  EXPENSE_CATEGORIES,
  cashTotal,
  expenseBookCsvRows,
  expenseTotal,
  expensesByCategory,
  expensesByQuarter,
  missingDetailsText,
  parseExpensesCsv,
  type ExpenseEntry,
} from "./expenses"

function entry(over: Partial<ExpenseEntry>): ExpenseEntry {
  return {
    id: `${over.paidAt}-${over.amount}`,
    paidAt: "2026-01-05T00:00:00.000Z",
    supplier: "OVH",
    label: "Hébergement",
    category: "SOFTWARE",
    amount: 30,
    paymentMethod: "CARD",
    reference: "FR123",
    documentName: null,
    documentType: null,
    ...over,
  }
}

const entries = [
  entry({ amount: 0.1 }),
  entry({ paidAt: "2026-03-31T00:00:00.000Z", amount: 0.2, paymentMethod: "CASH", reference: null, documentName: "ticket.jpg" }),
  entry({ paidAt: "2026-04-01T00:00:00.000Z", supplier: "Fnac", label: "Écran", category: "EQUIPMENT", amount: 199.9, paymentMethod: null, reference: null }),
  entry({ paidAt: "2026-04-10T00:00:00.000Z", supplier: "Fnac", label: "Remboursement", category: "EQUIPMENT", amount: -50 }),
]

describe("dépenses", () => {
  it("totalise par trimestre, par catégorie et en espèces", () => {
    expect(expensesByQuarter(entries).map((q) => q.total)).toEqual([0.3, 149.9, 0, 0])
    expect(expensesByCategory(entries).map((c) => [c.category, c.total])).toEqual([["EQUIPMENT", 149.9], ["SOFTWARE", 0.3]])
    expect(expenseTotal(entries)).toBe(150.2)
    expect(cashTotal(entries)).toBe(0.2)
  })

  it("dit ce qui manque au registre ; un fichier joint vaut référence", () => {
    expect(missingDetailsText(entries)).toBe("1 dépense sans mode de règlement et 1 sans référence de justificatif")
    expect(missingDetailsText(entries.slice(0, 2))).toBeNull()
  })

  it("exporte un CSV que l'import sait relire", () => {
    const rows = expenseBookCsvRows(entries, 2026)
    expect(rows[1]).toEqual(["05/01/2026", "OVH", "FR123", "Hébergement", "Logiciels et abonnements", "Carte bancaire", "0,10"])
    expect(rows[2][2]).toBe("ticket.jpg")
    expect(rows.at(-2)).toEqual(["", "", "", "Total 2026", "", "", "150,20"])
    expect(rows.at(-1)).toEqual(["", "", "", "dont espèces", "", "", "0,20"])
    const { entries: read, errors } = parseExpensesCsv(rows.map((r) => r.join(";")).join("\n"))
    expect(errors).toEqual([])
    expect(read).toHaveLength(4)
    expect(read[2]).toEqual({ paidAt: "2026-04-01", supplier: "Fnac", label: "Écran", category: "EQUIPMENT", amount: 199.9, paymentMethod: "", reference: null })
  })

  it("signale les lignes et les colonnes illisibles", () => {
    expect(parseExpensesCsv("Date,Montant\n01/02/2026,5").errors).toEqual(["Colonne « Fournisseur » introuvable."])
    const { entries: read, errors } = parseExpensesCsv("Date;Fournisseur;Montant\n32/01/2026;OVH;5\n01/02/2026;;0\n01/02/2026;OVH;5,50")
    expect(read).toEqual([{ paidAt: "2026-02-01", supplier: "OVH", label: "Achat", category: "OTHER", amount: 5.5, paymentMethod: "", reference: null }])
    expect(errors).toHaveLength(3)
  })

  it("a les mêmes catégories que le backend", () => {
    const rust = readFileSync("src-tauri/src/expenses.rs", "utf8").match(/const CATEGORIES[^=]*= &\[([^\]]*)\]/)![1]
    expect(rust.match(/[A-Z]+/g)).toEqual(EXPENSE_CATEGORIES.map((c) => c.value))
  })

  it("produit le registre en PDF", async () => {
    const bytes = await renderExpenseBookPdf({
      year: 2026,
      entries,
      issuer: { name: "Jeanne Martin EI", email: "jeanne@exemple.fr", siret: "44306184100047", address: "8 rue de Londres", postalCode: "75009", city: "Paris" },
    })
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-")
    if (process.env.EXPENSES_OUT) writeFileSync(process.env.EXPENSES_OUT, bytes)
  })
})
