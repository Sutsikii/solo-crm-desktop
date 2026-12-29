import { describe, expect, it } from "vitest"
import { renderInvoiceReminderEmail } from "./invoice-mailer"

const base = {
  number: "FAC-2026-0001",
  issuedAt: new Date(2026, 0, 10),
  dueDate: new Date(2026, 1, 10),
  total: 900,
  issuerName: "Moi EI",
  contact: { company: "Acme", email: "a@acme.fr" },
}

describe("relance d'une facture", () => {
  it("réclame le total sans avoir", async () => {
    const mail = await renderInvoiceReminderEmail({ ...base, level: 1 })
    expect(mail.body).toMatch(/d'un montant de 900,00\s€, arrivée/)
  })

  it("ne réclame que le reste dû après un avoir partiel", async () => {
    const mail = await renderInvoiceReminderEmail({ ...base, credited: 300, level: 3 })
    expect(mail.body).toMatch(/900,00\s€ \(reste dû après avoir : 600,00\s€\)/)
    expect(mail.body).toMatch(/régler la somme de 600,00\s€ sous 8 jours/)
  })
})
