import { zipSync, strToU8, type Zippable } from "fflate"
import { pdf } from "@react-pdf/renderer"
import type { ReactElement } from "react"
import type { DocumentProps } from "@react-pdf/renderer"
import { call } from "@/lib/data"
import { readDocument } from "@/app/actions/documents"
import { readExpenseDocument } from "@/app/actions/expenses"
import type { InvoiceIssuer } from "@/app/actions/invoices"
import { SpecificationPDFDocument } from "@/components/specification-pdf-document"
import { renderInvoicePdf, renderQuotePdf } from "@/lib/document-pdf"
import { toPdfContact } from "@/lib/einvoice"
import { expenseBookCsvRows, type ExpenseEntry } from "@/lib/expenses"
import { vatTotals } from "@/lib/vat"
import { dayKey } from "@/lib/quote-terms"

/** Nom utilisable sur Windows/macOS/Linux : sans caractères interdits ni point final. */
function safeName(value: string, fallback = "sans-nom") {
  const cleaned = value
    // eslint-disable-next-line no-control-regex -- caractères interdits dans un nom de fichier
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 80)
  return cleaned || fallback
}

/** Comme safeName, en gardant l'extension d'un nom trop long. */
function safeFileName(value: string) {
  const dot = value.lastIndexOf(".")
  const ext = dot > 0 && value.length - dot <= 6 ? value.slice(dot) : ""
  return safeName(ext ? value.slice(0, dot) : value, "justificatif").slice(0, 70) + safeName(ext, "")
}

/** Garantit l'unicité d'un nom dans un dossier (insensible à la casse) en suffixant « (2) », « (3)… ». */
function uniqueIn(used: Set<string>, name: string) {
  const dot = name.lastIndexOf(".")
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ""
  let candidate = name
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})${ext}`
  used.add(candidate.toLowerCase())
  return candidate
}

function contactLabel(c: {
  type: string
  firstName: string | null
  lastName: string | null
  company: string | null
  email: string | null
}) {
  const person = [c.firstName, c.lastName].filter(Boolean).join(" ")
  return (c.type === "COMPANY" ? c.company || person : person || c.company) || c.email || "Sans nom"
}

const stamp = (d: Date) => `${dayKey(d)}_${String(d.getHours()).padStart(2, "0")}h${String(d.getMinutes()).padStart(2, "0")}`

const csvCell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`

async function renderPdf(element: ReactElement<DocumentProps>) {
  const blob = await pdf(element).toBlob()
  return new Uint8Array(await blob.arrayBuffer())
}

type Line = { label: string; quantity: number; unitPrice: number; vatRate?: number | null }
type ExportData = {
  user: { id: string; name: string; email: string }
  issuer: InvoiceIssuer
  contacts: {
    id: string
    type: string
    status: string
    firstName: string | null
    lastName: string | null
    company: string | null
    email: string | null
    phone: string | null
    address: string | null
    postalCode?: string | null
    city?: string | null
    country?: string | null
    siren?: string | null
    vatNumber?: string | null
    notes: string | null
    createdAt: string
    invoices: {
      number: string
      title: string | null
      type: string
      status: string
      issuedAt: string
      dueDate: string | null
      paidAt: string | null
      vatMention: boolean
      vatTreatment?: string | null
      lines: Line[]
      operationNature?: string | null
      deliveryAddress?: string | null
      deliveryPostalCode?: string | null
      deliveryCity?: string | null
      deliveryCountry?: string | null
      creditedInvoice?: { number: string; issuedAt: string } | null
    }[]
    quotes: {
      number: string
      title: string | null
      issuedAt: string
      dailyRate: number | null
      validUntil?: string | null
      vatMention?: boolean
      vatTreatment?: string | null
      paymentTerms?: string | null
      executionDelay?: string | null
      notes?: string | null
      lines: Line[]
    }[]
    documents: { id: string; name: string }[]
    emailLogs: { createdAt: string; status: string; subject: string; html: string }[]
    specifications: {
      title: string
      markdown: string
      updatedAt: string
      quote: { number: string } | null
      invoice: { number: string } | null
    }[]
  }[]
  expenses: ExpenseEntry[]
  emailLogs: unknown[]
  snapshot: unknown
}

export async function buildExportZip() {
  const now = new Date()
  const errors: string[] = []
  const files: Zippable = {}
  const put = (path: string, data: Uint8Array | string) => {
    files[path] = typeof data === "string" ? strToU8(data) : new Uint8Array(data)
  }

  const { issuer, contacts, expenses, emailLogs, snapshot } = await call<ExportData>("get_export_data")

  // ── Base de données ──
  put("database/snapshot.json", JSON.stringify(snapshot))
  put("database/emails.json", JSON.stringify(emailLogs, null, 2))

  const counts = { contacts: 0, invoices: 0, quotes: 0, specifications: 0, documents: 0, emails: 0, expenses: 0 }
  const invoiceRows: string[] = [
    ["Numéro", "Client", "Type", "Statut", "Émise le", "Échéance", "Payée le", "Total HT (€)", "TVA (€)", "Total TTC (€)"]
      .map(csvCell)
      .join(";"),
  ]
  const usedFolders = new Set<string>()

  for (const contact of contacts) {
    counts.contacts++
    const label = contactLabel(contact)
    const folder = `clients/${uniqueIn(usedFolders, safeName(label, "Sans nom"))}`
    const contactInfo = toPdfContact(contact)

    put(
      `${folder}/fiche.txt`,
      [
        label,
        "",
        `Type : ${contact.type === "COMPANY" ? "Société" : "Particulier"}`,
        `Statut : ${contact.status}`,
        `E-mail : ${contact.email ?? ""}`,
        `Téléphone : ${contact.phone ?? ""}`,
        `Adresse : ${[contact.address, [contact.postalCode, contact.city].filter(Boolean).join(" "), contact.country].filter(Boolean).join(", ")}`,
        `Créé le : ${dayKey(new Date(contact.createdAt))}`,
        "",
        "Notes :",
        contact.notes ?? "",
        "",
      ].join("\n")
    )

    // Factures (Factur-X, comme à l'envoi)
    const usedInvoices = new Set<string>()
    for (const inv of contact.invoices) {
      const lines = inv.lines.map((l) => ({
        label: l.label,
        quantity: l.quantity,
        unitPrice: Number(l.unitPrice),
        vatRate: l.vatRate,
      }))
      const totals = vatTotals(lines)
      invoiceRows.push(
        [
          inv.number,
          label,
          inv.type,
          inv.status,
          dayKey(inv.issuedAt),
          inv.dueDate ? dayKey(inv.dueDate) : "",
          inv.paidAt ? dayKey(inv.paidAt) : "",
          totals.ht.toFixed(2),
          totals.vat.toFixed(2),
          totals.ttc.toFixed(2),
        ]
          .map(csvCell)
          .join(";")
      )

      try {
        const { bytes: finalPdf, warning } = await renderInvoicePdf(inv, contactInfo, issuer)
        if (warning) errors.push(`Facture ${inv.number} : ${warning} exporté`)

        put(`${folder}/factures/${uniqueIn(usedInvoices, `${safeName(inv.number)}.pdf`)}`, finalPdf)
        counts.invoices++
      } catch (e) {
        errors.push(`Facture ${inv.number} (${label}) : ${e instanceof Error ? e.message : e}`)
      }
    }

    // Devis
    const usedQuotes = new Set<string>()
    for (const quote of contact.quotes) {
      try {
        const data = await renderQuotePdf(quote, contactInfo, issuer)
        put(`${folder}/devis/${uniqueIn(usedQuotes, `${safeName(quote.number)}.pdf`)}`, data)
        counts.quotes++
      } catch (e) {
        errors.push(`Devis ${quote.number} (${label}) : ${e instanceof Error ? e.message : e}`)
      }
    }

    // Cahiers des charges : PDF + Markdown source
    const usedSpecs = new Set<string>()
    for (const spec of contact.specifications) {
      const name = uniqueIn(usedSpecs, safeName(spec.title, "cahier-des-charges"))
      put(`${folder}/cahiers-des-charges/${name}.md`, `# ${spec.title}\n\n${spec.markdown}`)
      try {
        const data = await renderPdf(
          <SpecificationPDFDocument
            spec={{
              title: spec.title,
              markdown: spec.markdown,
              updatedAt: spec.updatedAt,
              quoteNumber: spec.quote?.number ?? null,
              invoiceNumber: spec.invoice?.number ?? null,
            }}
            contact={contactInfo}
            issuer={issuer}
          />
        )
        put(`${folder}/cahiers-des-charges/${name}.pdf`, data)
      } catch (e) {
        errors.push(`Cahier des charges « ${spec.title} » (${label}) : ${e instanceof Error ? e.message : e}`)
      }
      counts.specifications++
    }

    // Documents importés
    const usedDocs = new Set<string>()
    for (const doc of contact.documents) {
      try {
        const data = await readDocument(doc.id)
        put(`${folder}/documents/${uniqueIn(usedDocs, safeName(doc.name, "document"))}`, data)
        counts.documents++
      } catch (e) {
        errors.push(`Document « ${doc.name} » (${label}) : ${e instanceof Error ? e.message : e}`)
      }
    }

    // Historique des e-mails (lisibles dans un navigateur)
    const usedMails = new Set<string>()
    for (const mail of contact.emailLogs) {
      const name = `${stamp(new Date(mail.createdAt))}_${mail.status}_${safeName(mail.subject, "sans-objet").slice(0, 60)}.html`
      put(`${folder}/emails/${uniqueIn(usedMails, name)}`, mail.html)
      counts.emails++
    }
  }

  put("factures.csv", "﻿" + invoiceRows.join("\r\n") + "\r\n")

  // Dépenses : registre des achats et justificatifs, par année
  for (const year of new Set(expenses.map((e) => e.paidAt.slice(0, 4)))) {
    const list = expenses.filter((e) => e.paidAt.startsWith(year))
    const csv = expenseBookCsvRows(list, Number(year)).map((r) => r.map(csvCell).join(";"))
    put(`depenses/${year}/registre-des-achats-${year}.csv`, "\uFEFF" + csv.join("\r\n") + "\r\n")
    const usedReceipts = new Set<string>()
    for (const e of list) {
      counts.expenses++
      if (!e.documentName) continue
      try {
        const name = `${e.paidAt.slice(0, 10)} ${safeName(e.supplier).slice(0, 40)} - ${safeFileName(e.documentName)}`
        put(`depenses/${year}/justificatifs/${uniqueIn(usedReceipts, name)}`, await readExpenseDocument(e.id))
      } catch (err) {
        errors.push(`Justificatif « ${e.documentName} » (${e.supplier}) : ${err instanceof Error ? err.message : err}`)
      }
    }
  }

  if (errors.length > 0) put("ERREURS.txt", errors.join("\n") + "\n")

  put(
    "LISEZMOI.txt",
    [
      `Export du CRM — ${issuer.name}`,
      `Généré le ${now.toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}`,
      "",
      "Contenu",
      "-------",
      "database/snapshot.json  Sauvegarde complète de la base (tous les utilisateurs).",
      "                        Se restaure via Administration > Base de données > Importer.",
      "database/emails.json    Journal des e-mails (envoyés, échecs, brouillons) de ce compte.",
      "factures.csv            Liste des factures (ouvrable dans Excel).",
      "depenses/<année>/       Registre des achats (CSV) et justificatifs",
      "clients/<client>/       Un dossier par client de ce compte :",
      "  fiche.txt             Coordonnées et notes",
      "  factures/             PDF des factures (Factur-X)",
      "  devis/                PDF des devis",
      "  cahiers-des-charges/  Cahiers des charges (PDF + Markdown modifiable)",
      "  documents/            Fichiers importés sur la fiche",
      "  emails/               Copie HTML de chaque e-mail",
      "",
      `${counts.contacts} clients, ${counts.invoices} factures, ${counts.quotes} devis, ${counts.specifications} cahiers des charges, ${counts.documents} documents, ${counts.emails} e-mails, ${counts.expenses} dépenses.`,
      errors.length > 0 ? `\n${errors.length} élément(s) n'ont pas pu être exportés : voir ERREURS.txt.` : "",
      "",
    ].join("\n")
  )

  return {
    data: zipSync(files),
    filename: `crm-export-${dayKey(now)}.zip`,
    counts,
    errorCount: errors.length,
  }
}
