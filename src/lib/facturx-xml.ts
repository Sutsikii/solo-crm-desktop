// XML Factur-X embarqué dans le PDF des factures : profil EN 16931 (« Comfort »),
// avec les règles françaises de la facture électronique (réforme 2026-2027) :
// SIREN et adresses électroniques des deux parties, cadre de facturation
// (nature de l'opération), notes obligatoires (pénalités, indemnité, escompte),
// catégorie de TVA et motif d'exonération, référence de la facture d'origine
// sur les avoirs. Validé en CI par Mustang (schematron EN 16931 + PDF/A-3).

import { xmlQuantity } from "./quantity"
import { DEFAULT_VAT_RATE, isFrenchTerritory, vatMentionText, vatOf, type VatTreatment } from "./vat"

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function formatDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}${m}${day}`
}

const round2 = (x: number) => Math.round(x * 100) / 100
const amount = (x: number) => round2(x).toFixed(2)

export type OperationNature = "GOODS" | "SERVICES" | "MIXED"

export type FacturXAddress = {
  line?: string | null
  postalCode?: string | null
  city?: string | null
  /** Code ISO à 2 lettres ; FR si absent. */
  country?: string | null
}

export type FacturXInvoiceData = {
  number: string
  issueDate: Date
  dueDate?: Date
  seller: {
    name: string
    siret?: string
    vatNumber?: string
    email?: string
    address?: FacturXAddress
    iban?: string
    bic?: string
  }
  buyer: {
    name: string
    email?: string
    /** SIREN (ou SIRET, dont on garde les 9 premiers chiffres) du client professionnel. */
    siren?: string
    /** N° de TVA intracommunautaire du client. */
    vatNumber?: string
    address?: FacturXAddress
  }
  /** Adresse de livraison, si différente de celle du client. */
  delivery?: FacturXAddress & { name?: string }
  lines: {
    id: number
    description: string
    quantity: number
    unitPrice: number
    totalPrice: number
    /** Taux de TVA en % (TVA française seulement). */
    vatRate?: number
  }[]
  /** Ignoré : le total est recalculé à partir des lignes (règle BR-CO-10). */
  totalHT?: number
  currency?: string
  /** Avoir : TypeCode 381, montants exprimés en positif (convention EN 16931). */
  creditNote?: boolean
  /** Facture d'acompte : TypeCode 386. */
  deposit?: boolean
  /** Avoir : facture d'origine (BT-25/26). */
  precedingInvoice?: { number: string; issueDate?: Date }
  operationNature?: OperationNature
  /** Client professionnel (indemnité forfaitaire de 40 €). */
  b2b?: boolean
  /** Franchise en base si absent. */
  vat?: { treatment: VatTreatment; mention?: string; onDebits?: boolean }
}

/** Catégorie de TVA (UNCL 5305) et code du motif d'exonération (liste VATEX) de chaque régime. */
const VAT_CATEGORIES: Record<VatTreatment, { code: string; reasonCode?: string }> = {
  FRANCHISE: { code: "E", reasonCode: "VATEX-FR-FRANCHISE" },
  DOMESTIC: { code: "S" },
  REVERSE_CHARGE: { code: "AE", reasonCode: "VATEX-EU-AE" },
  INTRA_EU_GOODS: { code: "K", reasonCode: "VATEX-EU-IC" },
  EXPORT: { code: "G", reasonCode: "VATEX-EU-G" },
  OUTSIDE_SCOPE: { code: "O", reasonCode: "VATEX-EU-O" },
}

/** Régimes où le n° de TVA des deux parties est obligatoire. */
const NEEDS_VAT_NUMBERS: VatTreatment[] = ["REVERSE_CHARGE", "INTRA_EU_GOODS"]

/** Cadre de facturation (BT-23) : B1 biens, S1 services, M1 mixte. */
export function businessProcess(nature: OperationNature = "SERVICES"): string {
  return { GOODS: "B1", SERVICES: "S1", MIXED: "M1" }[nature]
}

export function sirenOf(value?: string | null): string | undefined {
  const digits = value?.replace(/\D/g, "").slice(0, 9)
  return digits && digits.length === 9 ? digits : undefined
}

function addressXml(a: FacturXAddress | undefined, indent: string): string {
  const parts = [
    a?.postalCode ? `<ram:PostcodeCode>${escapeXml(a.postalCode)}</ram:PostcodeCode>` : "",
    a?.line ? `<ram:LineOne>${escapeXml(a.line.replace(/\s*\n\s*/g, ", "))}</ram:LineOne>` : "",
    a?.city ? `<ram:CityName>${escapeXml(a.city)}</ram:CityName>` : "",
    `<ram:CountryID>${escapeXml((a?.country || "FR").toUpperCase())}</ram:CountryID>`,
  ].filter(Boolean)
  return `${indent}<ram:PostalTradeAddress>\n${parts.map((p) => `${indent}  ${p}`).join("\n")}\n${indent}</ram:PostalTradeAddress>`
}

/** Adresse électronique (BT-34/BT-49) : le SIREN (schéma 0225, annuaire PPF), sinon l'e-mail. */
function endpointXml(siren: string | undefined, email: string | undefined, indent: string): string {
  if (siren) {
    return `${indent}<ram:URIUniversalCommunication>\n${indent}  <ram:URIID schemeID="0225">${siren}</ram:URIID>\n${indent}</ram:URIUniversalCommunication>`
  }
  if (email) {
    return `${indent}<ram:URIUniversalCommunication>\n${indent}  <ram:URIID schemeID="EM">${escapeXml(email)}</ram:URIID>\n${indent}</ram:URIUniversalCommunication>`
  }
  return ""
}

function contactXml(email: string | undefined, indent: string): string {
  if (!email) return ""
  return `${indent}<ram:DefinedTradeContact>\n${indent}  <ram:EmailURIUniversalCommunication>\n${indent}    <ram:URIID>${escapeXml(email)}</ram:URIID>\n${indent}  </ram:EmailURIUniversalCommunication>\n${indent}</ram:DefinedTradeContact>`
}

function legalXml(siren: string | undefined, indent: string): string {
  if (!siren) return ""
  return `${indent}<ram:SpecifiedLegalOrganization>\n${indent}  <ram:ID schemeID="0002">${siren}</ram:ID>\n${indent}</ram:SpecifiedLegalOrganization>`
}

export function generateFacturXXml(data: FacturXInvoiceData): string {
  const currency = data.currency ?? "EUR"
  const typeCode = data.creditNote ? "381" : data.deposit ? "386" : "380"
  // Avoir : montants positifs. Un prix net ne peut pas être négatif (BR-27) :
  // une ligne en moins (acompte déduit) passe en quantité négative.
  const sign = data.creditNote ? -1 : 1
  const lines = data.lines.map((l) => {
    let price = round2(l.unitPrice * sign)
    let quantity = l.quantity
    if (price < 0) {
      price = -price
      quantity = -quantity
    }
    return { ...l, price, quantity, total: round2(l.totalPrice * sign) }
  })
  const total = round2(lines.reduce((s, l) => s + l.total, 0))

  const treatment = data.vat?.treatment ?? "FRANCHISE"
  const { code: vatCategory, reasonCode } = VAT_CATEGORIES[treatment]
  // Hors champ (O) : ni taux, ni n° de TVA des parties (BR-O-02, BR-O-05).
  const outOfScope = vatCategory === "O"
  const rateOf = (l: { vatRate?: number }) => (treatment === "DOMESTIC" ? (l.vatRate ?? DEFAULT_VAT_RATE) : 0)
  const rates = [...new Set(lines.map(rateOf))].sort((a, b) => b - a)
  if (rates.length === 0) rates.push(rateOf({}))
  const taxes = rates.map((rate) => {
    const base = round2(lines.filter((l) => rateOf(l) === rate).reduce((s, l) => s + l.total, 0))
    return { rate, base, vat: vatOf(base, rate) }
  })
  const totalVat = round2(taxes.reduce((s, t) => s + t.vat, 0))
  const grandTotal = amount(total + totalVat)
  const mention = data.vat?.mention ?? vatMentionText(treatment, data.issueDate, { business: data.b2b })

  const sellerSiren = sirenOf(data.seller.siret)
  const buyerSiren = sirenOf(data.buyer.siren)

  const linesXml = lines
    .map(
      (line) => `    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument>
        <ram:LineID>${line.id}</ram:LineID>
      </ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct>
        <ram:Name>${escapeXml(line.description)}</ram:Name>
      </ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement>
        <ram:NetPriceProductTradePrice>
          <ram:ChargeAmount>${amount(line.price)}</ram:ChargeAmount>
        </ram:NetPriceProductTradePrice>
      </ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery>
        <ram:BilledQuantity unitCode="C62">${xmlQuantity(line.quantity)}</ram:BilledQuantity>
      </ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax>
          <ram:TypeCode>VAT</ram:TypeCode>
          <ram:CategoryCode>${vatCategory}</ram:CategoryCode>${
            outOfScope ? "" : `\n          <ram:RateApplicablePercent>${rateOf(line)}</ram:RateApplicablePercent>`
          }
        </ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation>
          <ram:LineTotalAmount>${amount(line.total)}</ram:LineTotalAmount>
        </ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>`
    )
    .join("\n")

  // Notes obligatoires en France (BR-FR-05) : indemnité forfaitaire (PMT),
  // pénalités de retard (PMD), escompte (AAB).
  const notes: [string, string][] = [
    [
      "PMT",
      data.b2b
        ? "Indemnité forfaitaire pour frais de recouvrement en cas de retard de paiement : 40 EUR (art. D441-5 du Code de commerce)."
        : "Indemnité forfaitaire pour frais de recouvrement : non applicable (client non professionnel).",
    ],
    ["PMD", "En cas de retard de paiement, pénalités au taux de trois fois le taux d'intérêt légal (art. L441-10 du Code de commerce)."],
    ["AAB", "Pas d'escompte pour paiement anticipé."],
  ]
  const notesXml = notes
    .map(
      ([code, text]) => `    <ram:IncludedNote>
      <ram:Content>${escapeXml(text)}</ram:Content>
      <ram:SubjectCode>${code}</ram:SubjectCode>
    </ram:IncludedNote>`
    )
    .join("\n")

  const sellerTaxXml = data.seller.vatNumber && !outOfScope
    ? `        <ram:SpecifiedTaxRegistration>
          <ram:ID schemeID="VA">${escapeXml(data.seller.vatNumber)}</ram:ID>
        </ram:SpecifiedTaxRegistration>`
    : data.seller.siret
      ? `        <ram:SpecifiedTaxRegistration>
          <ram:ID schemeID="FC">${escapeXml(data.seller.siret.replace(/\s/g, ""))}</ram:ID>
        </ram:SpecifiedTaxRegistration>`
      : ""

  const buyerTaxXml =
    data.buyer.vatNumber && !outOfScope
      ? `        <ram:SpecifiedTaxRegistration>
          <ram:ID schemeID="VA">${escapeXml(data.buyer.vatNumber)}</ram:ID>
        </ram:SpecifiedTaxRegistration>`
      : ""

  // Livraison intracommunautaire : pays et date de livraison obligatoires
  // (BR-IC-11, BR-IC-12) ; à défaut, adresse du client et date d'émission.
  const intraEuGoods = treatment === "INTRA_EU_GOODS"
  const shipTo: FacturXInvoiceData["delivery"] = data.delivery ?? (intraEuGoods ? (data.buyer.address ?? {}) : undefined)
  const deliveryXml = shipTo
    ? `
      <ram:ShipToTradeParty>${shipTo.name ? `\n        <ram:Name>${escapeXml(shipTo.name)}</ram:Name>` : ""}
${addressXml(shipTo, "        ")}
      </ram:ShipToTradeParty>${
        intraEuGoods
          ? `
      <ram:ActualDeliverySupplyChainEvent>
        <ram:OccurrenceDateTime>
          <udt:DateTimeString format="102">${formatDate(data.issueDate)}</udt:DateTimeString>
        </ram:OccurrenceDateTime>
      </ram:ActualDeliverySupplyChainEvent>`
          : ""
      }
    `
    : ""

  const taxesXml = taxes
    .map((t) =>
      [
        "      <ram:ApplicableTradeTax>",
        `        <ram:CalculatedAmount>${amount(t.vat)}</ram:CalculatedAmount>`,
        "        <ram:TypeCode>VAT</ram:TypeCode>",
        reasonCode && mention ? `        <ram:ExemptionReason>${escapeXml(mention)}</ram:ExemptionReason>` : "",
        `        <ram:BasisAmount>${amount(t.base)}</ram:BasisAmount>`,
        `        <ram:CategoryCode>${vatCategory}</ram:CategoryCode>`,
        reasonCode ? `        <ram:ExemptionReasonCode>${reasonCode}</ram:ExemptionReasonCode>` : "",
        // Option pour les débits : TVA exigible à la date de la facture (BT-8 = 5).
        data.vat?.onDebits ? "        <ram:DueDateTypeCode>5</ram:DueDateTypeCode>" : "",
        outOfScope ? "" : `        <ram:RateApplicablePercent>${t.rate}</ram:RateApplicablePercent>`,
        "      </ram:ApplicableTradeTax>",
      ]
        .filter(Boolean)
        .join("\n")
    )
    .join("\n")

  const iban = data.seller.iban?.replace(/\s/g, "")
  const paymentMeansXml =
    iban && !data.creditNote
      ? `      <ram:SpecifiedTradeSettlementPaymentMeans>
        <ram:TypeCode>58</ram:TypeCode>
        <ram:PayeePartyCreditorFinancialAccount>
          <ram:IBANID>${escapeXml(iban)}</ram:IBANID>
        </ram:PayeePartyCreditorFinancialAccount>${
          data.seller.bic
            ? `
        <ram:PayeeSpecifiedCreditorFinancialInstitution>
          <ram:BICID>${escapeXml(data.seller.bic.replace(/\s/g, ""))}</ram:BICID>
        </ram:PayeeSpecifiedCreditorFinancialInstitution>`
            : ""
        }
      </ram:SpecifiedTradeSettlementPaymentMeans>\n`
      : ""

  const termsText = data.creditNote
    ? "Avoir : montant à déduire ou à rembourser."
    : data.dueDate
      ? "Paiement au plus tard à la date d'échéance."
      : "Paiement à réception de la facture."
  const dueDateXml = data.dueDate
    ? `
        <ram:DueDateDateTime>
          <udt:DateTimeString format="102">${formatDate(data.dueDate)}</udt:DateTimeString>
        </ram:DueDateDateTime>`
    : ""

  const precedingXml = data.precedingInvoice
    ? `
      <ram:InvoiceReferencedDocument>
        <ram:IssuerAssignedID>${escapeXml(data.precedingInvoice.number)}</ram:IssuerAssignedID>${
          data.precedingInvoice.issueDate
            ? `
        <ram:FormattedIssueDateTime>
          <qdt:DateTimeString format="102">${formatDate(data.precedingInvoice.issueDate)}</qdt:DateTimeString>
        </ram:FormattedIssueDateTime>`
            : ""
        }
      </ram:InvoiceReferencedDocument>`
    : ""

  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice
  xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
  xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100"
  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
    <ram:BusinessProcessSpecifiedDocumentContextParameter>
      <ram:ID>${businessProcess(data.operationNature)}</ram:ID>
    </ram:BusinessProcessSpecifiedDocumentContextParameter>
    <ram:GuidelineSpecifiedDocumentContextParameter>
      <ram:ID>urn:cen.eu:en16931:2017</ram:ID>
    </ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>${escapeXml(data.number)}</ram:ID>
    <ram:TypeCode>${typeCode}</ram:TypeCode>
    <ram:IssueDateTime>
      <udt:DateTimeString format="102">${formatDate(data.issueDate)}</udt:DateTimeString>
    </ram:IssueDateTime>
${notesXml}
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
${linesXml}
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty>
        <ram:Name>${escapeXml(data.seller.name)}</ram:Name>
${[
  legalXml(sellerSiren, "        "),
  contactXml(data.seller.email, "        "),
  addressXml(data.seller.address, "        "),
  endpointXml(sellerSiren, data.seller.email, "        "),
  sellerTaxXml,
]
  .filter(Boolean)
  .join("\n")}
      </ram:SellerTradeParty>
      <ram:BuyerTradeParty>
        <ram:Name>${escapeXml(data.buyer.name)}</ram:Name>
${[
  legalXml(buyerSiren, "        "),
  contactXml(data.buyer.email, "        "),
  addressXml(data.buyer.address, "        "),
  endpointXml(buyerSiren, data.buyer.email, "        "),
  buyerTaxXml,
]
  .filter(Boolean)
  .join("\n")}
      </ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery>${deliveryXml}</ram:ApplicableHeaderTradeDelivery>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>${currency}</ram:InvoiceCurrencyCode>
${paymentMeansXml}${taxesXml}
      <ram:SpecifiedTradePaymentTerms>
        <ram:Description>${escapeXml(termsText)}</ram:Description>${dueDateXml}
      </ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>${amount(total)}</ram:LineTotalAmount>
        <ram:TaxBasisTotalAmount>${amount(total)}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="${currency}">${amount(totalVat)}</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>${grandTotal}</ram:GrandTotalAmount>
        <ram:DuePayableAmount>${grandTotal}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>${precedingXml}
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`
}

/** Données manquantes pour une facture électronique valide, à afficher avant l'envoi. */
export function facturXWarnings(data: FacturXInvoiceData): string[] {
  const w: string[] = []
  if (!data.seller.name.trim()) w.push("Votre nom ou raison sociale n'est pas renseigné (Paramètres > Entreprise).")
  if (!sirenOf(data.seller.siret)) w.push("Votre SIRET n'est pas renseigné (Paramètres > Entreprise).")
  if (!data.seller.address?.postalCode || !data.seller.address?.city)
    w.push("Votre adresse est incomplète (Paramètres > Entreprise).")
  if (data.b2b && isFrenchTerritory(data.buyer.address?.country) && !sirenOf(data.buyer.siren))
    w.push("Le SIREN du client est manquant (fiche contact).")
  if (data.b2b && (!data.buyer.address?.postalCode || !data.buyer.address?.city))
    w.push("L'adresse du client est incomplète (code postal et ville, fiche contact).")
  if (NEEDS_VAT_NUMBERS.includes(data.vat?.treatment ?? "FRANCHISE")) {
    if (!data.buyer.vatNumber) w.push("Le n° de TVA du client est obligatoire (fiche contact).")
    if (!data.seller.vatNumber) w.push("Votre n° de TVA intracommunautaire est obligatoire (Paramètres > Entreprise).")
  }
  if (data.creditNote && !data.precedingInvoice) w.push("L'avoir n'est relié à aucune facture d'origine.")
  return w
}
