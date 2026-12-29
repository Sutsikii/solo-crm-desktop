import { describe, expect, it } from "vitest"
import {
  groupByQuarter,
  parseCsvAmount,
  parseCsvDate,
  parseExternalReceiptsCsv,
  quarterOf,
  receiptNature,
  receiptsBookCsvRows,
  unknownMethodCount,
  yearTotal,
  type ReceiptEntry,
} from "./receipts-book"

function entry(over: Partial<ReceiptEntry>): ReceiptEntry {
  return {
    id: over.number ?? over.title ?? "x",
    paidAt: "2026-01-15T00:00:00.000Z",
    number: "FAC-2026-0001",
    type: "STANDARD",
    title: "Site",
    contactId: "c1",
    client: "Acme",
    amount: 100,
    paymentMethod: "TRANSFER",
    creditedNumber: null,
    ...over,
  }
}

const entries = [
  entry({ number: "FAC-2026-0003", paidAt: "2026-07-01T00:00:00.000Z", amount: 1234.5, paymentMethod: null }),
  entry({ number: "FAC-2026-0001", paidAt: "2026-03-31T00:00:00.000Z", amount: 0.1 }),
  entry({ number: "FAC-2026-0002", paidAt: "2026-01-02T00:00:00.000Z", amount: 0.2, type: "DEPOSIT", paymentMethod: "CHECK" }),
  entry({ number: "AV-2026-0001", paidAt: "2026-07-15T00:00:00.000Z", amount: -200, type: "CREDIT_NOTE", creditedNumber: "FAC-2026-0003", title: null }),
]

describe("livre des recettes", () => {
  it("range chaque encaissement dans son trimestre, sans décalage de fuseau", () => {
    expect(quarterOf("2026-03-31T00:00:00.000Z")).toBe(1)
    expect(quarterOf("2026-04-01T00:00:00.000Z")).toBe(2)
    expect(quarterOf("2026-12-31T23:30:00.000Z")).toBe(4)
  })

  it("totalise par trimestre et par an, avoirs déduits", () => {
    const q = groupByQuarter(entries)
    expect(q.map((x) => x.entries.map((e) => e.number))).toEqual([
      ["FAC-2026-0002", "FAC-2026-0001"],
      [],
      ["FAC-2026-0003", "AV-2026-0001"],
      [],
    ])
    expect(q.map((x) => x.total)).toEqual([0.3, 0, 1034.5, 0])
    expect(yearTotal(entries)).toBe(1034.8)
    expect(unknownMethodCount(entries)).toBe(1)
  })

  it("décrit la nature de la recette", () => {
    expect(receiptNature(entries[2])).toBe("Acompte — Site")
    expect(receiptNature(entries[3])).toBe("Remboursement (avoir sur FAC-2026-0003)")
  })

  it("exporte un CSV lisible par un tableur français", () => {
    const rows = receiptsBookCsvRows(entries, 2026)
    expect(rows[0][0]).toBe("Date d'encaissement")
    expect(rows[1]).toEqual(["02/01/2026", "FAC-2026-0002", "Acme", "Acompte — Site", "Chèque", "0,20"])
    expect(rows[3]).toEqual(["", "", "", "Total T1 2026", "", "0,30"])
    expect(rows.find((r) => r[1] === "FAC-2026-0003")?.[4]).toBe("Non renseigné")
    expect(rows.find((r) => r[1] === "AV-2026-0001")?.[5]).toBe("-200,00")
    expect(rows.at(-1)).toEqual(["", "", "", "Total 2026", "", "1034,80"])
  })
})

describe("recettes hors CRM", () => {
  it("passent après les factures du même jour et prennent leur libellé comme nature", () => {
    const ext = entry({ number: null, type: "EXTERNAL", title: "Prestation", contactId: null, external: true })
    const inv = entry({ number: "FAC-2026-0001" })
    const [q1] = groupByQuarter([ext, inv])
    expect(q1.entries.map((e) => e.number)).toEqual(["FAC-2026-0001", null])
    expect(receiptNature(ext)).toBe("Prestation")
    expect(receiptsBookCsvRows([ext], 2026)[1].slice(0, 4)).toEqual(["15/01/2026", "", "Acme", "Prestation"])
  })

  it("lit dates et montants à la française", () => {
    expect(parseCsvDate("22/12/2023")).toBe("2023-12-22")
    expect(parseCsvDate("2/1/2024")).toBe("2024-01-02")
    expect(parseCsvDate("2024-07-16")).toBe("2024-07-16")
    expect(parseCsvDate("31/02/2024")).toBeNull()
    expect(parseCsvDate("22 décembre")).toBeNull()
    expect(parseCsvAmount("1 400,00 €")).toBe(1400)
    expect(parseCsvAmount("1.400,50")).toBe(1400.5)
    expect(parseCsvAmount("700.5")).toBe(700.5)
    expect(parseCsvAmount("-82")).toBe(-82)
    expect(parseCsvAmount("abc")).toBeNull()
  })

  it("importe un CSV, y compris celui exporté par le livre des recettes", () => {
    const csv = [
      "\uFEFFDate d'encaissement;N° de pièce;Client;Nature;Mode de règlement;Montant (€)",
      "22/12/2023;;NWS;Prestation;Virement;700,00",
      '29/04/2025;F-12;"Neoma - Le viking";;;500',
      "",
    ].join("\r\n")
    const { entries, errors } = parseExternalReceiptsCsv(csv)
    expect(errors).toEqual([])
    expect(entries).toEqual([
      { paidAt: "2023-12-22", client: "NWS", label: "Prestation", amount: 700, paymentMethod: "TRANSFER", reference: null },
      { paidAt: "2025-04-29", client: "Neoma - Le viking", label: "Prestation", amount: 500, paymentMethod: "", reference: "F-12" },
    ])
  })

  it("signale les lignes illisibles et les colonnes manquantes", () => {
    expect(parseExternalReceiptsCsv("Client,Montant\nNWS,700").errors).toEqual(["Colonne « Date » introuvable."])
    const { entries, errors } = parseExternalReceiptsCsv("Date,Montant\n22 décembre,700\n01/02/2024,0")
    expect(entries).toEqual([])
    expect(errors).toHaveLength(2)
    expect(errors[0]).toMatch(/^Ligne 2 : date/)
    expect(errors[1]).toMatch(/^Ligne 3 : montant/)
  })
})
