import { describe, expect, it } from "vitest"
import { renderQuoteEmail, renderQuoteReminderEmail } from "./quote-mailer"
import { renderCustomMailHtml } from "./custom-mail"

const contact = { firstName: "Jeanne", lastName: "Martin", company: "Acme", email: "jeanne@acme.fr" }
const today = new Date(2026, 11, 16, 10)

describe("mails des devis", () => {
  it("envoi : montant, validité et « Bon pour accord »", async () => {
    const mail = await renderQuoteEmail({
      number: "DEV-ACME-001",
      totals: { ht: 3250, vat: 0, ttc: 3250 },
      issuerName: "Moi EI",
      validUntil: "2027-01-15T00:00:00.000Z",
      contact,
    })
    expect(mail.to).toBe("jeanne@acme.fr")
    expect(mail.subject).toBe("Devis DEV-ACME-001")
    expect(mail.body).toContain("Bonjour Jeanne Martin,")
    expect(mail.body).toMatch(/3\s250,00\s€ HT, valable jusqu'au 15 janvier 2027\./)
    expect(mail.body).toContain("« Bon pour accord »")
    expect(mail.attachmentName).toBe("DEV-ACME-001.pdf")
    expect(mail.html).toContain("DEV-ACME-001")
  })

  it("en-tête et pied de mail au nom de l'expéditeur, sinon de l'émetteur", async () => {
    const base = { number: "DEV-1", totals: { ht: 100, vat: 0, ttc: 100 }, issuerName: "Moi EI", contact }
    expect((await renderQuoteEmail({ ...base, sender: "Atelier X" })).html).toContain("Atelier X · Tous droits réservés")
    expect((await renderQuoteEmail({ ...base, sender: "" })).html).toContain("Moi EI · Tous droits réservés")
  })

  it("mail libre sans nom d'expéditeur : ni en-tête ni pied", async () => {
    expect(await renderCustomMailHtml("Objet", "Texte", "")).not.toContain("Tous droits réservés")
  })

  it("envoi sans date de validité", async () => {
    const mail = await renderQuoteEmail({ number: "DEV-ACME-002", totals: { ht: 100, vat: 0, ttc: 100 }, issuerName: "Moi", contact })
    expect(mail.body).not.toContain("valable")
  })

  it("relance 1 : suivi avec rappel de validité", async () => {
    const mail = await renderQuoteReminderEmail({
      number: "DEV-ACME-001",
      title: "Site web",
      issuedAt: "2026-12-01T00:00:00.000Z",
      totals: { ht: 3250, vat: 0, ttc: 3250 },
      issuerName: "Moi",
      validUntil: "2026-12-31T00:00:00.000Z",
      level: 1,
      contact,
      today,
    })
    expect(mail.subject).toBe("Suivi du devis DEV-ACME-001 (Site web)")
    expect(mail.body).toContain("envoyé le 1 décembre 2026")
    expect(mail.body).toContain("valable jusqu'au 31 décembre 2026.")
    expect(mail.html).toContain("Suivi : devis")
  })

  it("relance 2 : dernière relance, expiration proche signalée", async () => {
    const mail = await renderQuoteReminderEmail({
      number: "DEV-ACME-001",
      issuedAt: "2026-12-01T00:00:00.000Z",
      totals: { ht: 3250, vat: 0, ttc: 3250 },
      issuerName: "Moi",
      validUntil: "2026-12-17T00:00:00.000Z",
      level: 2,
      contact,
      today,
    })
    expect(mail.subject).toBe("Dernière relance : devis DEV-ACME-001")
    expect(mail.body).toContain("valable jusqu'au 17 décembre 2026, c'est-à-dire demain.")
    expect(mail.body).toContain("« Bon pour accord »")
  })

  it("le brouillon modifié remplace le texte par défaut", async () => {
    const mail = await renderQuoteReminderEmail({
      number: "DEV-ACME-001",
      issuedAt: "2026-12-01",
      totals: { ht: 10, vat: 0, ttc: 10 },
      issuerName: "Moi",
      level: 1,
      contact,
      draft: { subject: "Petit rappel", body: "Coucou" },
    })
    expect(mail.subject).toBe("Petit rappel")
    expect(mail.body).toBe("Coucou")
  })
})
