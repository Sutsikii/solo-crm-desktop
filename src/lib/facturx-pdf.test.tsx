// PDF Factur-X complet (PDF/A-3b + XML EN 16931) pour les cas types.
// Avec FACTURX_OUT=<dossier>, les PDF sont écrits sur disque : la CI les fait
// valider par Mustang (veraPDF + schematron EN 16931), voir .github/workflows/tests.yml.
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { registerPdfFonts } from "./pdf-fonts"
import { renderInvoiceFacturX } from "./invoice-mailer"
import type { PDFInvoiceContactInfo, PDFInvoiceData, PDFInvoiceIssuerInfo } from "@/components/invoice-pdf-document"

const fonts = path.resolve(import.meta.dirname, "../assets/fonts")

const issuer: PDFInvoiceIssuerInfo = {
  name: "Jeanne Martin EI",
  email: "jeanne@exemple.fr",
  legalForm: "EI",
  siret: "44306184100047",
  address: "8 rue de Londres",
  postalCode: "75009",
  city: "Paris",
  iban: "FR76 3000 6000 0112 3456 7890 189",
  bic: "AGRIFRPP",
  activityType: "SERVICES_BNC",
}

const company: PDFInvoiceContactInfo = {
  type: "COMPANY",
  firstName: null,
  lastName: null,
  company: "Acme SAS",
  email: "compta@acme.fr",
  phone: null,
  address: "1 quai Ouest",
  postalCode: "69002",
  city: "Lyon",
  country: "FR",
  siren: "552100554",
}

const foreign = (country: string, vatNumber: string | null, extra: Partial<PDFInvoiceContactInfo> = {}): PDFInvoiceContactInfo => ({
  ...company,
  company: "Beispiel GmbH",
  email: "rechnung@example.com",
  address: "Hauptstrasse 5",
  postalCode: "1000",
  city: "Exempleville",
  country,
  siren: null,
  vatNumber,
  ...extra,
})

const person: PDFInvoiceContactInfo = {
  type: "INDIVIDUAL",
  firstName: "Paul",
  lastName: "Durand",
  company: null,
  email: "paul@exemple.fr",
  phone: null,
  address: "3 avenue Foch",
  postalCode: "13001",
  city: "Marseille",
}

const base: PDFInvoiceData = {
  number: "FAC-2026-0042",
  type: "STANDARD",
  title: "Site vitrine",
  issuedAt: "2026-12-15T00:00:00.000Z",
  dueDate: "2027-01-14T00:00:00.000Z",
  vatTreatment: "FRANCHISE",
  lines: [
    { label: "Développement", quantity: 2.5, unitPrice: "450" },
    { label: "Acompte déjà facturé : facture FAC-2026-0040", quantity: 1, unitPrice: "-300" },
  ],
}

const taxedLines = [
  { label: "Développement", quantity: 2.5, unitPrice: "450", vatRate: 20 },
  { label: "Livre imprimé", quantity: 3, unitPrice: "33.33", vatRate: 5.5 },
  { label: "Acompte déjà facturé : facture FAC-2026-0040", quantity: 1, unitPrice: "-300", vatRate: 20 },
]

const taxed: PDFInvoiceData = { ...base, vatTreatment: "DOMESTIC", lines: taxedLines }

const cases: [string, PDFInvoiceData, PDFInvoiceContactInfo][] = [
  [
    "facture-pro-livraison",
    { ...base, operationNature: "MIXED", delivery: { address: "Entrepôt, 5 rue du Port", postalCode: "33000", city: "Bordeaux", country: "FR" } },
    company,
  ],
  ["facture-particulier", { ...base, number: "FAC-2026-0043", dueDate: null }, person],
  [
    "avoir",
    {
      ...base,
      number: "AV-2026-0001",
      type: "CREDIT_NOTE",
      lines: base.lines.map((l) => ({ ...l, unitPrice: String(-Number(l.unitPrice)) })),
      creditedInvoice: { number: "FAC-2026-0042", issuedAt: "2026-12-15T00:00:00.000Z" },
    },
    company,
  ],
  // Mention de franchise du CIBS (pièces émises à partir du 1er janvier 2027).
  ["facture-2027", { ...base, number: "FAC-2027-0001", issuedAt: "2027-01-01T00:00:00.000Z", dueDate: "2027-01-31T00:00:00.000Z" }, company],
  ["acompte", { ...base, number: "FAC-2026-0040", type: "DEPOSIT", lines: [{ label: "Acompte de 30 %", quantity: 1, unitPrice: "300" }] }, company],
  ["tva-deux-taux", { ...taxed, number: "FAC-2026-0050" }, company],
  [
    "tva-avoir",
    {
      ...taxed,
      number: "AV-2026-0002",
      type: "CREDIT_NOTE",
      lines: taxedLines.map((l) => ({ ...l, unitPrice: String(-Number(l.unitPrice)) })),
      creditedInvoice: { number: "FAC-2026-0050", issuedAt: "2026-12-15T00:00:00.000Z" },
    },
    company,
  ],
  ["autoliquidation-ue", { ...base, number: "FAC-2026-0051", vatTreatment: "REVERSE_CHARGE" }, foreign("BE", "BE0123456749")],
  [
    "autoliquidation-ue-2027",
    { ...base, number: "FAC-2027-0002", vatTreatment: "REVERSE_CHARGE", issuedAt: "2027-01-04T00:00:00.000Z", dueDate: null },
    foreign("DE", "DE123456789"),
  ],
  ["livraison-ue", { ...base, number: "FAC-2026-0052", vatTreatment: "INTRA_EU_GOODS", operationNature: "GOODS" }, foreign("DE", "DE123456789")],
  ["exportation", { ...base, number: "FAC-2026-0053", vatTreatment: "EXPORT", operationNature: "GOODS" }, foreign("CH", null)],
  ["service-hors-ue", { ...base, number: "FAC-2026-0054", vatTreatment: "OUTSIDE_SCOPE" }, foreign("US", null)],
  ["particulier-hors-ue", { ...base, number: "FAC-2026-0055", vatTreatment: "OUTSIDE_SCOPE" }, foreign("US", null, { type: "INDIVIDUAL", firstName: "Ann", lastName: "Lee", company: null })],
]

// Entreprise avec n° de TVA et option pour les débits, sauf pour les cas en franchise simple.
const issuerOf = (invoice: PDFInvoiceData) =>
  invoice.vatTreatment === "FRANCHISE" ? issuer : { ...issuer, vatNumber: "FR83443061841", vatOnDebits: true }

beforeAll(() => {
  registerPdfFonts({
    regular: path.join(fonts, "LiberationSans-Regular.ttf"),
    bold: path.join(fonts, "LiberationSans-Bold.ttf"),
    italic: path.join(fonts, "LiberationSans-Italic.ttf"),
  })
})

describe("PDF Factur-X", () => {
  it.each(cases)("%s", async (name, invoice, contact) => {
    const rendered = await renderInvoiceFacturX({ pdfData: invoice, contact, issuer: issuerOf(invoice) })
    expect(rendered.warnings).toEqual([])
    const bytes = await rendered.facturX()
    const text = new TextDecoder("latin1").decode(bytes)
    expect(text.startsWith("%PDF-1.7")).toBe(true)
    expect(text).toContain("/OutputIntents")
    expect(text).toContain("factur-x.xml")
    expect(text).not.toContain("/Helvetica")
    const out = process.env.FACTURX_OUT
    if (out) {
      mkdirSync(out, { recursive: true })
      writeFileSync(path.join(out, `${name}.pdf`), bytes)
      writeFileSync(path.join(out, `${name}.xml`), rendered.xml)
    }
  }, 30_000)
})
