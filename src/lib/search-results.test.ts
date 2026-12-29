import { describe, expect, it } from "vitest"
import { formatSearchAmount, groupSearchResults, searchDetail, searchStatus, type SearchResult } from "./search-results"

const base = { subtitle: "", url: "/" }
const invoice: SearchResult = {
  ...base,
  id: "i1",
  type: "invoice",
  title: "FAC-2026-0001",
  subtitle: "Refonte du site",
  client: "Acme",
  amount: 1200.5,
  status: "PAID",
  kind: "STANDARD",
}

describe("recherche Ctrl+K", () => {
  it("groupe les résultats dans l'ordre contacts, factures, devis, produits", () => {
    const groups = groupSearchResults([
      { ...base, id: "p", type: "product", title: "Logo" },
      { ...base, id: "q", type: "quote", title: "DEV-1" },
      invoice,
      { ...base, id: "c", type: "contact", title: "Acme" },
    ])
    expect(groups.map((g) => g.label)).toEqual(["Contacts", "Factures", "Devis", "Produits"])
    expect(groupSearchResults([invoice]).map((g) => g.type)).toEqual(["invoice"])
  })

  it("affiche montant, statut et client", () => {
    expect(formatSearchAmount(1200.5)).toBe("1 200,50 €")
    expect(formatSearchAmount(-450)).toBe("-450,00 €")
    expect(searchStatus(invoice)).toEqual({ label: "Payée", variant: "success" })
    expect(searchStatus({ ...invoice, type: "quote", status: "ACCEPTED" })?.label).toBe("Accepté")
    expect(searchStatus({ ...invoice, status: "INCONNU" })).toBeNull()
    expect(searchStatus({ ...base, id: "c", type: "contact", title: "x" })).toBeNull()
    expect(searchDetail(invoice)).toBe("Acme · Refonte du site")
    expect(searchDetail({ ...invoice, kind: "CREDIT_NOTE", subtitle: "" })).toBe("Avoir · Acme")
  })

  it("cartes du tableau d'idées : groupe Idées, badge « Archivée »", () => {
    const card: SearchResult = { ...base, id: "k", type: "card", title: "Podcast", status: "ACTIVE" }
    expect(groupSearchResults([card])[0].label).toBe("Idées")
    expect(searchStatus(card)).toBeNull()
    expect(searchStatus({ ...card, status: "ARCHIVED" })?.label).toBe("Archivée")
  })

  it("tâches : client et échéance, badge « Faite »", () => {
    const today = new Date(2026, 11, 16, 10)
    const task: SearchResult = { ...base, id: "t", type: "task", title: "Rappeler", client: "Acme", status: "TODO", dueDate: "2026-12-15T00:00:00.000Z" }
    expect(searchDetail(task, today)).toBe("Acme · En retard d'un jour")
    expect(searchStatus(task)).toBeNull()
    expect(searchDetail({ ...task, dueDate: null }, today)).toBe("Acme")
    const done = { ...task, status: "DONE" }
    expect(searchDetail(done, today)).toBe("Acme")
    expect(searchStatus(done)?.label).toBe("Faite")
    expect(groupSearchResults([task, invoice]).map((g) => g.label)).toEqual(["Factures", "Tâches"])
  })
})
