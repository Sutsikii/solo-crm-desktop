import { describe, expect, it } from "vitest"
import { facturXWarnings, generateFacturXXml } from "./facturx-xml"

const base = {
  number: "FAC-2026-0001",
  issueDate: new Date(2026, 11, 15),
  dueDate: new Date(2027, 0, 14),
  seller: { name: "Moi & Co", siret: "12345678900011" },
  buyer: { name: "Acme <SA>", siren: "98765432100012" },
  lines: [
    { id: 1, description: "Développement", quantity: 2, unitPrice: 450, totalPrice: 900 },
    { id: 2, description: "Hébergement", quantity: 1, unitPrice: 19.99, totalPrice: 19.99 },
  ],
  totalHT: 919.99,
}

describe("Factur-X", () => {
  it("facture : type 380, montants, dates, caractères échappés", () => {
    const xml = generateFacturXXml(base)
    expect(xml).toContain("<ram:TypeCode>380</ram:TypeCode>")
    expect(xml).toContain("FAC-2026-0001")
    expect(xml).toContain("20261215")
    expect(xml).toContain("919.99")
    expect(xml).toContain("Moi &amp; Co")
    expect(xml).toContain("Acme &lt;SA&gt;")
    expect(xml).not.toContain("Acme <SA>")
  })

  it("quantité décimale : point décimal, ligne arrondie au centime", () => {
    const xml = generateFacturXXml({
      ...base,
      lines: [{ id: 1, description: "Atelier", quantity: 0.5, unitPrice: 333.33, totalPrice: 166.67 }],
      totalHT: 166.67,
    })
    expect(xml).toContain('<ram:BilledQuantity unitCode="C62">0.5</ram:BilledQuantity>')
    expect(xml).toContain("<ram:LineTotalAmount>166.67</ram:LineTotalAmount>")
    expect(xml).not.toContain("0,5")
  })

  it("avoir : type 381, montants en positif", () => {
    const xml = generateFacturXXml({
      ...base,
      creditNote: true,
      totalHT: -919.99,
      lines: base.lines.map((l) => ({ ...l, unitPrice: -l.unitPrice, totalPrice: -l.totalPrice })),
    })
    expect(xml).toContain("<ram:TypeCode>381</ram:TypeCode>")
    expect(xml).toContain("919.99")
    expect(xml).not.toContain("-919.99")
    expect(xml).not.toContain("-450")
  })
})

describe("Factur-X EN 16931 (règles françaises)", () => {
  const full = {
    ...base,
    seller: { name: "Moi", siret: "44306184100047", email: "moi@x.fr", address: { line: "8 rue de Londres", postalCode: "75009", city: "Paris" }, iban: "FR76 3000 6000 0112 3456 7890 189" },
    buyer: { name: "Acme", siren: "552 100 554", address: { line: "1 quai Ouest", postalCode: "69002", city: "Lyon" } },
    b2b: true,
  }

  it("profil, cadre de facturation, SIREN et adresses électroniques, franchise", () => {
    const xml = generateFacturXXml({ ...full, operationNature: "MIXED" })
    expect(xml).toContain("<ram:ID>urn:cen.eu:en16931:2017</ram:ID>")
    expect(xml).toContain("<ram:ID>M1</ram:ID>")
    expect(xml).toContain('<ram:ID schemeID="0002">443061841</ram:ID>')
    expect(xml).toContain('<ram:URIID schemeID="0225">552100554</ram:URIID>')
    expect(xml).toContain("<ram:ExemptionReasonCode>VATEX-FR-FRANCHISE</ram:ExemptionReasonCode>")
    expect(xml).toContain("<ram:IBANID>FR7630006000011234567890189</ram:IBANID>")
    for (const code of ["PMT", "PMD", "AAB"]) expect(xml).toContain(`<ram:SubjectCode>${code}</ram:SubjectCode>`)
    expect(xml).toContain("<ram:CityName>Lyon</ram:CityName>")
    expect(generateFacturXXml(full)).toContain("<ram:ID>S1</ram:ID>")
  })

  it("motif d'exonération : article du CIBS à partir du 1er janvier 2027", () => {
    expect(generateFacturXXml(full)).toContain("<ram:ExemptionReason>TVA non applicable, art. 293 B du CGI</ram:ExemptionReason>")
    expect(generateFacturXXml({ ...full, issueDate: new Date(2027, 0, 1) })).toContain(
      "<ram:ExemptionReason>TVA non applicable, art. L. 233-3 du CIBS</ram:ExemptionReason>"
    )
  })

  it("ligne en moins (acompte déduit) : prix positif, quantité négative", () => {
    const xml = generateFacturXXml({
      ...full,
      lines: [
        { id: 1, description: "Dev", quantity: 2, unitPrice: 450, totalPrice: 900 },
        { id: 2, description: "Acompte", quantity: 1, unitPrice: -300, totalPrice: -300 },
      ],
    })
    expect(xml).not.toContain("<ram:ChargeAmount>-")
    expect(xml).toContain('<ram:BilledQuantity unitCode="C62">-1</ram:BilledQuantity>')
    expect(xml).toContain("<ram:GrandTotalAmount>600.00</ram:GrandTotalAmount>")
  })

  it("avoir : référence de la facture d'origine ; acompte : type 386 ; livraison", () => {
    const avoir = generateFacturXXml({ ...full, creditNote: true, precedingInvoice: { number: "FAC-2026-0001", issueDate: new Date(2026, 0, 5) } })
    expect(avoir).toContain("<ram:IssuerAssignedID>FAC-2026-0001</ram:IssuerAssignedID>")
    expect(avoir).toContain('<qdt:DateTimeString format="102">20260105</qdt:DateTimeString>')
    expect(generateFacturXXml({ ...full, deposit: true })).toContain("<ram:TypeCode>386</ram:TypeCode>")
    const shipped = generateFacturXXml({ ...full, delivery: { line: "5 rue du Port", postalCode: "33000", city: "Bordeaux" } })
    expect(shipped).toContain("<ram:ShipToTradeParty>")
    expect(shipped).toContain("<ram:CityName>Bordeaux</ram:CityName>")
  })

  it("données manquantes signalées", () => {
    expect(facturXWarnings(full)).toEqual([])
    const w = facturXWarnings({ ...full, buyer: { name: "Acme" }, creditNote: true })
    expect(w.join(" ")).toContain("SIREN du client")
    expect(w.join(" ")).toContain("adresse du client")
    expect(w.join(" ")).toContain("facture d'origine")
  })
})

describe("Factur-X, régimes de TVA", () => {
  const seller = { name: "Moi", siret: "44306184100047", vatNumber: "FR83443061841" }
  const buyer = { name: "Kunde GmbH", vatNumber: "DE123456789", address: { city: "Berlin", postalCode: "10115", country: "DE" } }
  const xmlOf = (vat: Parameters<typeof generateFacturXXml>[0]["vat"], rates: number[] = []) =>
    generateFacturXXml({ ...base, seller, buyer, b2b: true, vat, lines: base.lines.map((l, i) => ({ ...l, vatRate: rates[i] })) })

  it("TVA française : un bloc par taux, total TTC", () => {
    const xml = xmlOf({ treatment: "DOMESTIC", onDebits: true }, [20, 5.5])
    expect(xml.match(/<ram:CategoryCode>S</g)).toHaveLength(4)
    expect(xml).toContain("<ram:CalculatedAmount>180.00</ram:CalculatedAmount>")
    expect(xml).toContain("<ram:CalculatedAmount>1.10</ram:CalculatedAmount>")
    expect(xml).toContain("<ram:RateApplicablePercent>5.5</ram:RateApplicablePercent>")
    expect(xml).toContain('<ram:TaxTotalAmount currencyID="EUR">181.10</ram:TaxTotalAmount>')
    expect(xml).toContain("<ram:DuePayableAmount>1101.09</ram:DuePayableAmount>")
    expect(xml).toContain("<ram:DueDateTypeCode>5</ram:DueDateTypeCode>")
    expect(xml).not.toContain("ExemptionReason")
  })

  it("autoliquidation : n° de TVA des deux parties et motif", () => {
    const xml = xmlOf({ treatment: "REVERSE_CHARGE" })
    expect(xml).toContain("VATEX-EU-AE")
    expect(xml).toContain("Autoliquidation")
    expect(xml).toContain('<ram:ID schemeID="VA">DE123456789</ram:ID>')
    expect(xml).toContain('<ram:ID schemeID="VA">FR83443061841</ram:ID>')
    expect(xml).toContain("<ram:DuePayableAmount>919.99</ram:DuePayableAmount>")
  })

  it("livraison UE : date et pays de livraison", () => {
    const xml = xmlOf({ treatment: "INTRA_EU_GOODS" })
    expect(xml).toContain("VATEX-EU-IC")
    expect(xml).toMatch(/<ram:ShipToTradeParty>[\s\S]*<ram:CountryID>DE<[\s\S]*<ram:ActualDeliverySupplyChainEvent>/)
  })

  it("hors champ : ni taux ni n° de TVA", () => {
    const xml = xmlOf({ treatment: "OUTSIDE_SCOPE" })
    expect(xml).toContain("VATEX-EU-O")
    expect(xml).not.toContain("RateApplicablePercent")
    expect(xml).not.toContain('schemeID="VA"')
  })

  it("alertes : SIREN pour les clients français, n° de TVA pour l'UE", () => {
    const data = { ...base, seller: { ...seller, vatNumber: undefined }, b2b: true, vat: { treatment: "REVERSE_CHARGE" as const } }
    const w = facturXWarnings({ ...data, buyer: { ...buyer, vatNumber: undefined, siren: undefined } }).join(" ")
    expect(w).not.toContain("SIREN")
    expect(w).toContain("n° de TVA du client")
    expect(w).toContain("Votre n° de TVA")
  })
})
