/**
 * Serveur MCP (stdio) pour piloter le CRM depuis Claude.
 *
 * Usage : node --import tsx mcp/server.ts   (voir .mcp.json)
 *
 * Même outils que la version web, sur la base SQLite de l'application de bureau
 * (crm.db dans le dossier de données de l'app, ou CRM_DATA_DIR). L'app peut
 * rester ouverte : SQLite (WAL) gère les accès des deux processus. Compte ciblé :
 * CRM_USER_EMAIL (défaut : l'unique utilisateur).
 *
 * Garde-fous : aucune suppression exposée, aucun envoi d'e-mail, les devis et
 * factures sont créés en BROUILLON par défaut. stdout est réservé au protocole MCP :
 * tout log passe par stderr.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"
import os from "node:os"
import path from "node:path"
import fs from "node:fs"
import crypto from "node:crypto"
import { parseEnv } from "node:util"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { renderCustomMailHtml } from "../src/lib/custom-mail"
import { addMonths, detectPeriod, planInvoiceDuplicate } from "../src/lib/invoice-duplicate"
import { nextDefinitiveNumber, provisionalNumber, type NumberedInvoice } from "../src/lib/invoice-numbering"
import { linesTotal } from "../src/lib/quantity"
import { dayKey } from "../src/lib/quote-terms"
import { isFrenchTerritory, vatTotals, vatTreatmentOf } from "../src/lib/vat"

// ── Base de données ─────────────────────────────────────────────────────────

function dataDir() {
  if (process.env.CRM_DATA_DIR) return process.env.CRM_DATA_DIR
  const id = "com.sutsiki.crm" // identifiant Tauri (src-tauri/tauri.conf.json)
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData/Roaming"), id)
  if (process.platform === "darwin") return path.join(os.homedir(), "Library/Application Support", id)
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local/share"), id)
}

/** Nom de l'expéditeur des mails, réglé dans l'application (crm.env). */
function mailSender() {
  const file = path.join(dataDir(), "crm.env")
  const config = fs.existsSync(file) ? parseEnv(fs.readFileSync(file, "utf8")) : {}
  return process.env.GMAIL_FROM_NAME ?? config.GMAIL_FROM_NAME ?? ""
}

const dbPath = path.join(dataDir(), "crm.db")
if (!fs.existsSync(dbPath)) {
  console.error(`Base introuvable : ${dbPath} (lancer l'application une première fois, ou définir CRM_DATA_DIR)`)
  process.exit(1)
}

const db = new DatabaseSync(dbPath)
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")

type Row = Record<string, unknown>
type Param = SQLInputValue

const all = <T = Row>(sql: string, ...params: Param[]) => db.prepare(sql).all(...params) as T[]
const get = <T = Row>(sql: string, ...params: Param[]) => db.prepare(sql).get(...params) as T | undefined
const run = (sql: string, ...params: Param[]) => db.prepare(sql).run(...params)

/** Exécute `fn` dans une transaction IMMEDIATE (verrou d'écriture pris d'emblée). */
function transaction<T>(fn: () => T): T {
  db.exec("BEGIN IMMEDIATE")
  try {
    const result = fn()
    db.exec("COMMIT")
    return result
  } catch (e) {
    db.exec("ROLLBACK")
    throw e
  }
}

function insert(table: string, data: Row) {
  const keys = Object.keys(data)
  run(
    `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
    ...keys.map((k) => toParam(data[k])),
  )
}

function update(table: string, id: string, data: Row) {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined)
  if (keys.length === 0) return
  run(
    `UPDATE "${table}" SET ${keys.map((k) => `"${k}" = ?`).join(", ")} WHERE "id" = ?`,
    ...keys.map((k) => toParam(data[k])),
    id,
  )
}

function toParam(v: unknown): Param {
  if (v === undefined || v === null) return null
  if (typeof v === "boolean") return v ? 1 : 0
  if (v instanceof Date) return v.toISOString()
  return v as Param
}

/** Identifiant au format cuid, comme ceux créés par l'application. */
function newId() {
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"
  const bytes = crypto.randomBytes(24)
  return "c" + Array.from(bytes, (b) => alphabet[b % 36]).join("")
}

const nowIso = () => new Date().toISOString()
/** Jour local d'une date, à minuit UTC comme toutes les dates sans heure de l'application. */
const localDayIso = (d: Date = new Date()) => dateIso(dayKey(d))
const dateIso = (s: string) => new Date(s).toISOString()

// ── Numérotation (même logique que src-tauri/src/billing.rs et numbering.rs) ─
// Devis : série par client DEV-CLIENT-NNN. Factures : numéro provisoire en
// brouillon, numéro définitif FAC-AAAA-NNNN / AV-AAAA-NNNN à l'émission.

const CODE_MAX_LENGTH = 12

function slugifyContactCode(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, CODE_MAX_LENGTH)
}

function ensureContactCode(contact: ContactRow, userId: string): string {
  if (contact.code) return contact.code
  const base = slugifyContactCode(contact.company || contact.lastName || contact.firstName || "") || "CLIENT"
  let code = base
  for (let i = 2; get(`SELECT id FROM contact WHERE userId = ? AND code = ?`, userId, code); i++) {
    code = `${base}${i}`
  }
  update("contact", contact.id, { code })
  return code
}

/** Prochain numéro de devis du contact : max(séquence)+1. À appeler dans `transaction()`. */
function nextQuoteNumber(contactId: string, userId: string) {
  const prefix = "DEV"
  const contact = get<ContactRow>(`SELECT * FROM contact WHERE id = ? AND userId = ?`, contactId, userId)
  if (!contact) throw new Error("Contact introuvable")
  const code = ensureContactCode(contact, userId)
  const start = `${prefix}-${code}-`
  const existing = all<{ number: string }>(
    `SELECT number FROM "quote" WHERE userId = ? AND substr(number, 1, ?) = ?`,
    userId,
    start.length,
    start,
  )
  const last = existing.reduce((m, d) => Math.max(m, parseInt(d.number.slice(start.length), 10) || 0), 0)
  return `${start}${String(last + 1).padStart(3, "0")}`
}

/** Numéro définitif d'une facture émise le `issuedAt`. À appeler dans `transaction()`. */
function definitiveInvoiceNumber(type: string, issuedAt: string, userId: string, exceptId: string) {
  const others = all<NumberedInvoice>(
    `SELECT number, type, issuedAt FROM invoice WHERE userId = ? AND id != ?`,
    userId,
    exceptId,
  )
  return nextDefinitiveNumber(type, issuedAt, others)
}

// ── Types et mise en forme ──────────────────────────────────────────────────

type ContactRow = {
  id: string
  type: string
  status: string
  firstName: string | null
  lastName: string | null
  company: string | null
  email: string | null
  phone: string | null
  address: string | null
  notes: string | null
  code: string | null
}
type LineRow = { label: string; unitPrice: number; quantity: number; productId: string | null; vatRate: number | null }
type ContactBrief = { type: string; firstName: string | null; lastName: string | null; company: string | null }
type InvoiceRow = {
  id: string
  number: string
  title: string | null
  type: string
  status: string
  issuedAt: string
  dueDate: string | null
  paidAt: string | null
  vatMention: number | boolean
  vatTreatment: string | null
  quoteId: string | null
  contactId: string
  lines: LineRow[]
  contact?: ContactBrief
}
type QuoteRow = {
  id: string
  number: string
  title: string | null
  status: string
  issuedAt: string
  dailyRate: number | null
  vatTreatment: string | null
  contactId: string
  lines: LineRow[]
  contact?: ContactBrief
  invoices?: { number: string; status: string }[]
}

const CONTACT_TYPES = ["INDIVIDUAL", "COMPANY"] as const
const CONTACT_STATUSES = ["LEAD", "PROSPECT", "CLIENT", "INACTIVE"] as const
const INVOICE_STATUSES = ["DRAFT", "SENT", "PAID", "OVERDUE", "CANCELLED"] as const
const INVOICE_TYPES = ["STANDARD", "DEPOSIT", "BALANCE"] as const
const QUOTE_STATUSES = ["DRAFT", "SENT", "ACCEPTED", "REJECTED"] as const
const TASK_STATUSES = ["TODO", "IN_PROGRESS", "DONE"] as const

let cachedUserId: string | null = null

function getUserId() {
  if (cachedUserId) return cachedUserId
  const email = process.env.CRM_USER_EMAIL
  if (email) {
    const user = get<{ id: string }>(`SELECT id FROM "user" WHERE email = ?`, email)
    if (!user) throw new Error(`Aucun utilisateur avec l'e-mail ${email}`)
    return (cachedUserId = user.id)
  }
  const users = all<{ id: string }>(`SELECT id FROM "user" LIMIT 2`)
  if (users.length !== 1) {
    throw new Error("Plusieurs utilisateurs : définir CRM_USER_EMAIL dans l'environnement")
  }
  return (cachedUserId = users[0].id)
}

const day = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10) : null)

// Somme des lignes arrondies au centime (quantités décimales possibles).
const lineTotal = (lines: { unitPrice: number; quantity: number }[]) => linesTotal(lines)

const contactName = (c: ContactBrief) =>
  c.type === "COMPANY" && c.company ? c.company : [c.firstName, c.lastName].filter(Boolean).join(" ") || "—"

const linesOf = (table: "invoice_line" | "quote_line", fk: "invoiceId" | "quoteId", id: string) =>
  all<LineRow>(`SELECT label, unitPrice, quantity, productId, vatRate FROM "${table}" WHERE "${fk}" = ? ORDER BY rowid`, id)

const briefOf = (contactId: string) =>
  get<ContactBrief>(`SELECT type, firstName, lastName, company FROM contact WHERE id = ?`, contactId)

function loadInvoice(id: string, withContact = false): InvoiceRow {
  const inv = get<InvoiceRow>(`SELECT * FROM invoice WHERE id = ?`, id)!
  inv.lines = linesOf("invoice_line", "invoiceId", id)
  if (withContact) inv.contact = briefOf(inv.contactId)
  return inv
}

function loadQuote(id: string, withContact = false): QuoteRow {
  const q = get<QuoteRow>(`SELECT * FROM quote WHERE id = ?`, id)!
  q.lines = linesOf("quote_line", "quoteId", id)
  if (withContact) {
    q.contact = briefOf(q.contactId)
    q.invoices = all(`SELECT number, status FROM invoice WHERE quoteId = ? ORDER BY rowid`, id)
  }
  return q
}

function formatInvoice(inv: InvoiceRow) {
  return {
    id: inv.id,
    number: inv.number,
    title: inv.title,
    type: inv.type,
    status: inv.status,
    issuedAt: day(inv.issuedAt),
    dueDate: day(inv.dueDate),
    paidAt: day(inv.paidAt),
    vatMention: Boolean(inv.vatMention),
    contactId: inv.contactId,
    contact: inv.contact ? contactName(inv.contact) : undefined,
    vatTreatment: vatTreatmentOf(inv),
    total: lineTotal(inv.lines),
    totalTTC: vatTotals(inv.lines).ttc,
    lines: inv.lines.map((l) => ({ label: l.label, unitPrice: Number(l.unitPrice), quantity: l.quantity, vatRate: l.vatRate ?? undefined })),
  }
}

function formatQuote(q: QuoteRow) {
  return {
    id: q.id,
    number: q.number,
    title: q.title,
    status: q.status,
    issuedAt: day(q.issuedAt),
    contactId: q.contactId,
    contact: q.contact ? contactName(q.contact) : undefined,
    pricing: q.dailyRate
      ? {
          mode: "TJM",
          dailyRate: Number(q.dailyRate),
          totalDays: Math.round(q.lines.reduce((s, l) => s + l.quantity, 0) * 100) / 100,
        }
      : { mode: "FORFAIT" },
    vatTreatment: vatTreatmentOf(q),
    total: lineTotal(q.lines),
    totalTTC: vatTotals(q.lines).ttc,
    lines: q.lines.map((l) => ({ label: l.label, unitPrice: Number(l.unitPrice), quantity: l.quantity, vatRate: l.vatRate ?? undefined })),
    invoices: q.invoices,
  }
}

const SPEC_SUMMARY_SQL = `
  SELECT s.id, s.title, s.contactId, s.updatedAt, s.markdown,
         q.id AS quote_id, q.number AS quote_number,
         i.id AS invoice_id, i.number AS invoice_number
  FROM specification s
  LEFT JOIN quote q ON q.id = s.quoteId
  LEFT JOIN invoice i ON i.id = s.invoiceId`

function formatSpecificationSummary(s: Row) {
  return {
    id: s.id as string,
    title: s.title as string,
    contactId: s.contactId as string,
    quote: s.quote_id ? { id: s.quote_id as string, number: s.quote_number as string } : null,
    invoice: s.invoice_id ? { id: s.invoice_id as string, number: s.invoice_number as string } : null,
    updatedAt: s.updatedAt as string,
  }
}

const ok = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
})

/** Enveloppe chaque outil : erreurs renvoyées proprement au lieu de planter le serveur. */
function tool<S extends z.ZodRawShape>(
  server: McpServer,
  name: string,
  description: string,
  shape: S,
  handler: (args: z.infer<z.ZodObject<S>>, userId: string) => Promise<unknown> | unknown,
) {
  server.registerTool(name, { description, inputSchema: shape }, (async (args: z.infer<z.ZodObject<S>>) => {
    try {
      return ok(await handler(args, getUserId()))
    } catch (e) {
      return {
        isError: true,
        content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }],
      }
    }
  }) as never)
}

function requireContact(id: string, userId: string) {
  const contact = get<ContactRow>(`SELECT * FROM contact WHERE id = ? AND userId = ?`, id, userId)
  if (!contact) throw new Error("Contact introuvable")
  return contact
}

function requireInvoice(id: string, userId: string) {
  const invoice = get<InvoiceRow>(`SELECT * FROM invoice WHERE id = ? AND userId = ?`, id, userId)
  if (!invoice) throw new Error("Facture introuvable")
  return invoice
}

/**
 * Ce serveur ne crée que des documents en franchise de TVA. Les autres régimes
 * (TVA facturée, clients étrangers) se choisissent dans l'application, qui
 * vérifie les n° de TVA et les mentions.
 */
function requireFranchise(contactId: string, issuedAt: string, userId: string) {
  const company = get<{ vatSince: string | null }>(`SELECT vatSince FROM company_settings WHERE userId = ?`, userId)
  if (company?.vatSince && issuedAt.slice(0, 10) >= company.vatSince.slice(0, 10)) {
    throw new Error("La TVA est activée dans les paramètres : crée ce document dans l'application, qui calcule la TVA.")
  }
  const contact = get<{ type: string; country: string | null }>(`SELECT type, country FROM contact WHERE id = ?`, contactId)
  if (contact?.type === "COMPANY" && !isFrenchTerritory(contact.country)) {
    throw new Error("Client professionnel étranger : crée ce document dans l'application, qui choisit le régime de TVA et la mention.")
  }
}

/** Autoliquidation, exonérations : l'émission se fait dans l'application, qui vérifie les n° de TVA. */
function requireSimpleVat(doc: { vatTreatment: string | null }) {
  if (doc.vatTreatment && doc.vatTreatment !== "FRANCHISE") {
    throw new Error("Facture avec TVA ou pour un client étranger : fais-le dans l'application.")
  }
}

function insertLines(table: "invoice_line" | "quote_line", fk: "invoiceId" | "quoteId", parentId: string, lines: { label: string; unitPrice: number; quantity: number; productId?: string | null }[]) {
  for (const l of lines) {
    insert(table, {
      id: newId(),
      label: l.label,
      unitPrice: l.unitPrice,
      quantity: Math.round(l.quantity * 100) / 100,
      productId: l.productId ?? null,
      [fk]: parentId,
      createdAt: nowIso(),
    })
  }
}

const lineSchema = z.object({
  label: z.string(),
  unitPrice: z.number().describe("Prix unitaire en €"),
  quantity: z.number().positive().default(1).describe("Quantité, décimale possible (0.5 = une demi-journée)"),
})

// ── Serveur ──────────────────────────────────────────────────────────────────

const server = new McpServer({ name: "crm", version: "1.0.0" })

// Contacts

tool(
  server,
  "list_contacts",
  "Liste ou recherche les contacts (nom, société, e-mail). Renvoie id, type, statut.",
  {
    search: z.string().optional().describe("Texte recherché dans prénom, nom, société, e-mail"),
    type: z.enum(CONTACT_TYPES).optional(),
    status: z.enum(CONTACT_STATUSES).optional(),
  },
  ({ search, type, status }, userId) => {
    const where = ["userId = ?"]
    const params: Param[] = [userId]
    if (type) {
      where.push("type = ?")
      params.push(type)
    }
    if (status) {
      where.push("status = ?")
      params.push(status)
    }
    let contacts = all<ContactRow>(`SELECT * FROM contact WHERE ${where.join(" AND ")} ORDER BY createdAt DESC`, ...params)
    if (search) {
      const needle = search.toLowerCase()
      contacts = contacts.filter((c) =>
        [c.firstName, c.lastName, c.company, c.email].some((v) => v?.toLowerCase().includes(needle)),
      )
    }
    return contacts.slice(0, 50).map((c) => ({
      id: c.id,
      name: contactName(c),
      type: c.type,
      status: c.status,
      email: c.email,
      phone: c.phone,
      company: c.company,
    }))
  },
)

tool(
  server,
  "get_contact",
  "Détail d'un contact : coordonnées, notes, historique, devis, factures, cahiers des charges et tâches.",
  { id: z.string() },
  ({ id }, userId) => {
    const c = requireContact(id, userId)
    const events = all<Row>(`SELECT * FROM contact_event WHERE contactId = ? ORDER BY createdAt DESC LIMIT 10`, id)
    const invoices = all<{ id: string }>(`SELECT id FROM invoice WHERE contactId = ? ORDER BY createdAt DESC`, id)
    const quotes = all<{ id: string }>(`SELECT id FROM quote WHERE contactId = ? ORDER BY createdAt DESC`, id)
    const tasks = all<Row>(`SELECT * FROM task WHERE contactId = ? ORDER BY createdAt DESC`, id)
    const specs = all<Row>(`${SPEC_SUMMARY_SQL} WHERE s.contactId = ? ORDER BY s.updatedAt DESC`, id)
    return {
      id: c.id,
      type: c.type,
      status: c.status,
      firstName: c.firstName,
      lastName: c.lastName,
      company: c.company,
      email: c.email,
      phone: c.phone,
      address: c.address,
      notes: c.notes,
      events: events.map((e) => ({
        type: e.type,
        content: e.content,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        at: e.createdAt,
      })),
      invoices: invoices.map((i) => formatInvoice(loadInvoice(i.id))),
      quotes: quotes.map((q) => formatQuote(loadQuote(q.id))),
      specifications: specs.map(formatSpecificationSummary),
      tasks: tasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        dueDate: day(t.dueDate as string | null),
      })),
    }
  },
)

const contactFields = {
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  company: z.string().optional().describe("Nom de la société (obligatoire pour COMPANY)"),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
  notes: z.string().optional(),
}

tool(
  server,
  "create_contact",
  "Crée un contact (et son événement CREATED). INDIVIDUAL : prénom+nom requis. COMPANY : société requise. E-mail requis dans les deux cas.",
  {
    type: z.enum(CONTACT_TYPES),
    status: z.enum(CONTACT_STATUSES).default("LEAD"),
    ...contactFields,
  },
  (a, userId) => {
    if (!a.email) throw new Error("L'e-mail est requis")
    if (a.type === "INDIVIDUAL" && (!a.firstName || !a.lastName)) {
      throw new Error("Le prénom et le nom sont requis")
    }
    if (a.type === "COMPANY" && !a.company) throw new Error("Le nom de l'entreprise est requis")

    const id = newId()
    const now = nowIso()
    transaction(() => {
      insert("contact", {
        id,
        type: a.type,
        status: a.status,
        firstName: a.firstName ?? null,
        lastName: a.lastName ?? null,
        company: a.type === "COMPANY" ? a.company! : null,
        email: a.email,
        phone: a.phone ?? null,
        address: a.address ?? null,
        notes: a.notes ?? null,
        userId,
        createdAt: now,
        updatedAt: now,
      })
      insert("contact_event", { id: newId(), type: "CREATED", contactId: id, userId, createdAt: now })
    })
    return { id, name: contactName(requireContact(id, userId)) }
  },
)

tool(
  server,
  "update_contact",
  "Met à jour les champs fournis d'un contact (les autres sont conservés). Un changement de statut ou de type est historisé.",
  {
    id: z.string(),
    type: z.enum(CONTACT_TYPES).optional(),
    status: z.enum(CONTACT_STATUSES).optional(),
    ...contactFields,
  },
  ({ id, ...patch }, userId) => {
    const before = requireContact(id, userId)
    const data: Row = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
    const after = { ...before, ...data } as ContactRow

    if (after.type === "INDIVIDUAL" && (!after.firstName || !after.lastName)) {
      throw new Error("Le prénom et le nom sont requis")
    }
    if (after.type === "COMPANY" && !after.company) throw new Error("Le nom de l'entreprise est requis")
    if (after.type === "INDIVIDUAL") data.company = null

    transaction(() => {
      update("contact", id, { ...data, updatedAt: nowIso() })
      if (patch.status && patch.status !== before.status) {
        insert("contact_event", {
          id: newId(),
          type: "STATUS_CHANGE",
          fromStatus: before.status,
          toStatus: patch.status,
          contactId: id,
          userId,
          createdAt: nowIso(),
        })
      }
    })
    return { id, updated: Object.keys(data) }
  },
)

tool(
  server,
  "add_contact_note",
  "Ajoute une note à l'historique d'un contact.",
  { contactId: z.string(), content: z.string().min(1) },
  ({ contactId, content }, userId) => {
    requireContact(contactId, userId)
    insert("contact_event", { id: newId(), type: "NOTE", content, contactId, userId, createdAt: nowIso() })
    return { added: true }
  },
)

// E-mails (brouillons uniquement : l'envoi passe par l'application)

tool(
  server,
  "create_email_draft",
  "Crée un BROUILLON d'e-mail pour un contact (visible dans l'onglet Mails de sa fiche, à relire et envoyer depuis l'application). N'envoie rien. Texte brut, une ligne vide sépare les paragraphes.",
  {
    contactId: z.string(),
    subject: z.string().min(1).max(200),
    body: z.string().min(1).max(5000),
  },
  async ({ contactId, subject, body }, userId) => {
    const contact = requireContact(contactId, userId)
    if (!contact.email) throw new Error("Le contact n'a pas d'adresse e-mail")
    const cleanBody = body.trim()
    const cleanSubject = subject.replace(/[\r\n]+/g, " ").trim()
    const id = newId()
    insert("email_log", {
      id,
      kind: "CUSTOM",
      status: "DRAFT",
      to: contact.email,
      subject: cleanSubject,
      body: cleanBody,
      // Même gabarit que l'envoi depuis l'interface (src/lib/custom-mail.ts).
      html: await renderCustomMailHtml(cleanSubject, cleanBody, mailSender()),
      contactId,
      userId,
      createdAt: nowIso(),
    })
    return { id, to: contact.email, status: "DRAFT" }
  },
)

tool(
  server,
  "update_email_draft",
  "Modifie l'objet et/ou le texte d'un BROUILLON d'e-mail existant (jamais un mail déjà envoyé). N'envoie rien.",
  {
    draftId: z.string(),
    subject: z.string().min(1).max(200).optional(),
    body: z.string().min(1).max(5000).optional(),
  },
  async ({ draftId, subject, body }, userId) => {
    const draft = get<{ subject: string; body: string | null }>(
      `SELECT subject, body FROM email_log WHERE id = ? AND userId = ? AND status = 'DRAFT'`,
      draftId,
      userId,
    )
    if (!draft) throw new Error("Brouillon introuvable (ou déjà envoyé)")
    const newSubject = subject ? subject.replace(/[\r\n]+/g, " ").trim() : draft.subject
    const newBody = body ? body.trim() : (draft.body ?? "")
    update("email_log", draftId, {
      subject: newSubject,
      body: newBody,
      html: await renderCustomMailHtml(newSubject, newBody, mailSender()),
    })
    return { id: draftId, updated: true }
  },
)

// Factures

tool(
  server,
  "list_invoices",
  "Liste les factures avec total, statut et client. Filtres optionnels.",
  {
    status: z.enum(INVOICE_STATUSES).optional(),
    contactId: z.string().optional(),
    year: z.number().int().optional().describe("Année d'émission"),
  },
  ({ status, contactId, year }, userId) => {
    const where = ["userId = ?"]
    const params: Param[] = [userId]
    if (status) {
      where.push("status = ?")
      params.push(status)
    }
    if (contactId) {
      where.push("contactId = ?")
      params.push(contactId)
    }
    if (year) {
      where.push("issuedAt >= ? AND issuedAt < ?")
      params.push(dateIso(`${year}-01-01`), dateIso(`${year + 1}-01-01`))
    }
    const ids = all<{ id: string }>(`SELECT id FROM invoice WHERE ${where.join(" AND ")} ORDER BY createdAt DESC`, ...params)
    return ids.map((i) => formatInvoice(loadInvoice(i.id, true)))
  },
)

tool(
  server,
  "create_invoice",
  "Crée une facture pour un contact. Brouillon : numéro provisoire BROUILLON-…, le numéro définitif (FAC-AAAA-NNNN, série annuelle unique) est attribué à l'émission, dans l'ordre des dates. Statut BROUILLON par défaut : ne l'envoie pas. vatMention = mention « TVA non applicable ». Avec quoteId, la facture est rattachée au devis et, sans lignes fournies, reprend celles du devis (pour un acompte, passer type DEPOSIT et ses propres lignes).",
  {
    contactId: z.string(),
    quoteId: z.string().optional().describe("Devis d'origine (même contact)"),
    title: z.string().optional(),
    type: z.enum(INVOICE_TYPES).default("STANDARD"),
    status: z.enum(INVOICE_STATUSES).default("DRAFT"),
    issuedAt: z.string().optional().describe("YYYY-MM-DD, défaut aujourd'hui"),
    dueDate: z.string().optional().describe("YYYY-MM-DD"),
    vatMention: z.boolean().default(true),
    lines: z.array(lineSchema).min(1).optional().describe("Requis sans quoteId"),
  },
  (a, userId) => {
    requireContact(a.contactId, userId)

    let lines = a.lines
    let title = a.title
    if (a.quoteId) {
      const quote = get<QuoteRow>(`SELECT * FROM quote WHERE id = ? AND userId = ? AND contactId = ?`, a.quoteId, userId, a.contactId)
      if (!quote) throw new Error("Devis introuvable pour ce contact")
      requireSimpleVat(quote)
      lines ??= linesOf("quote_line", "quoteId", quote.id).map((l) => ({
        label: l.label,
        unitPrice: Number(l.unitPrice),
        quantity: l.quantity,
      }))
      title ??= quote.title ?? undefined
    }
    if (!lines?.length) throw new Error("Au moins une ligne est requise")

    const id = newId()
    const now = nowIso()
    const issuedAt = a.issuedAt ? dateIso(a.issuedAt) : localDayIso()
    requireFranchise(a.contactId, issuedAt, userId)
    transaction(() => {
      insert("invoice", {
        id,
        number:
          a.status === "DRAFT" ? provisionalNumber(id) : definitiveInvoiceNumber(a.type, issuedAt, userId, id),
        quoteId: a.quoteId ?? null,
        title: title ?? null,
        type: a.type,
        status: a.status,
        vatMention: a.vatMention,
        vatTreatment: a.vatMention ? "FRANCHISE" : null,
        issuedAt,
        dueDate: a.dueDate ? dateIso(a.dueDate) : null,
        paidAt: a.status === "PAID" ? localDayIso() : null,
        contactId: a.contactId,
        userId,
        createdAt: now,
        updatedAt: now,
      })
      insertLines("invoice_line", "invoiceId", id, lines!)
    })
    return formatInvoice(loadInvoice(id))
  },
)

tool(
  server,
  "duplicate_invoice",
  "Duplique une facture pour un autre mois (facturation mensuelle) : nouveau BROUILLON pour le même contact, même type, lignes, montants, mention TVA et devis lié, numéro provisoire (définitif à l'émission). Les mois cités dans le titre et les libellés (« octobre 2026 », « 10/2026 ») sont décalés vers le mois cible. Émise aujourd'hui, échéance avec le même délai que la source. N'envoie rien.",
  {
    invoiceId: z.string(),
    month: z.number().int().min(1).max(12).optional().describe("Mois cible 1-12, défaut : mois suivant la période de la source"),
    year: z.number().int().min(2000).max(2100).optional(),
  },
  (a, userId) => {
    requireInvoice(a.invoiceId, userId)
    const source = loadInvoice(a.invoiceId)
    requireSimpleVat(source)
    requireFranchise(source.contactId, localDayIso(), userId)
    const issuedAt = new Date(source.issuedAt)

    const next = addMonths(detectPeriod([source.title, ...source.lines.map((l) => l.label)], issuedAt), 1)
    const plan = planInvoiceDuplicate(
      { title: source.title, issuedAt, dueDate: source.dueDate ? new Date(source.dueDate) : null, lines: source.lines },
      { month: a.month ?? next.month, year: a.year ?? next.year },
      new Date(),
    )

    const id = newId()
    const now = nowIso()
    transaction(() => {
      insert("invoice", {
        id,
        number: provisionalNumber(id),
        quoteId: source.quoteId,
        title: plan.title,
        type: source.type,
        status: "DRAFT",
        vatMention: Boolean(source.vatMention),
        vatTreatment: source.vatTreatment,
        issuedAt: localDayIso(plan.issuedAt),
        dueDate: plan.dueDate ? localDayIso(plan.dueDate) : null,
        paidAt: null,
        contactId: source.contactId,
        userId,
        createdAt: now,
        updatedAt: now,
      })
      insertLines(
        "invoice_line",
        "invoiceId",
        id,
        source.lines.map((l, i) => ({ ...l, label: plan.labels[i] })),
      )
    })
    return formatInvoice(loadInvoice(id))
  },
)

// Devis

tool(
  server,
  "list_quotes",
  "Liste les devis avec total, statut, client et factures liées. Filtres optionnels.",
  {
    status: z.enum(QUOTE_STATUSES).optional(),
    contactId: z.string().optional(),
  },
  ({ status, contactId }, userId) => {
    const where = ["userId = ?"]
    const params: Param[] = [userId]
    if (status) {
      where.push("status = ?")
      params.push(status)
    }
    if (contactId) {
      where.push("contactId = ?")
      params.push(contactId)
    }
    const ids = all<{ id: string }>(`SELECT id FROM quote WHERE ${where.join(" AND ")} ORDER BY createdAt DESC`, ...params)
    return ids.map((q) => formatQuote(loadQuote(q.id, true)))
  },
)

tool(
  server,
  "create_quote",
  "Crée un devis pour un contact (numéro DEV-CLIENT-NNN automatique, série par client). Statut BROUILLON par défaut : ne l'envoie pas (l'envoi se fait depuis l'application). Au forfait par défaut ; avec dailyRate (TJM HT), le devis est au jour : la quantité de chaque ligne est un nombre de jours et son prix unitaire est le TJM (unitPrice ignoré).",
  {
    contactId: z.string(),
    title: z.string().optional(),
    status: z.enum(QUOTE_STATUSES).default("DRAFT"),
    issuedAt: z.string().optional().describe("YYYY-MM-DD, défaut aujourd'hui"),
    dailyRate: z.number().positive().optional().describe("TJM HT en € : devis au jour, quantités en jours"),
    lines: z
      .array(
        z.object({
          label: z.string(),
          unitPrice: z.number().optional().describe("Prix unitaire en € (requis sans dailyRate)"),
          quantity: z.number().positive().default(1).describe("Quantité, ou nombre de jours avec dailyRate ; décimale possible (0.5)"),
        }),
      )
      .min(1),
  },
  (a, userId) => {
    requireContact(a.contactId, userId)

    // Même règle que l'application : au TJM, prix unitaire = TJM.
    const lines = a.lines.map((l) => {
      const unitPrice = a.dailyRate ?? l.unitPrice
      if (unitPrice === undefined) throw new Error(`Prix unitaire manquant pour « ${l.label} » (ou passer dailyRate)`)
      return { label: l.label, quantity: l.quantity, unitPrice }
    })

    const issuedAt = a.issuedAt ? dateIso(a.issuedAt) : localDayIso()
    requireFranchise(a.contactId, issuedAt, userId)

    const id = newId()
    const now = nowIso()
    transaction(() => {
      insert("quote", {
        id,
        number: nextQuoteNumber(a.contactId, userId),
        title: a.title ?? null,
        status: a.status,
        issuedAt,
        vatMention: true,
        vatTreatment: "FRANCHISE",
        dailyRate: a.dailyRate ?? null,
        contactId: a.contactId,
        userId,
        createdAt: now,
        updatedAt: now,
      })
      insertLines("quote_line", "quoteId", id, lines)
    })
    return formatQuote(loadQuote(id))
  },
)

tool(
  server,
  "set_quote_status",
  "Change le statut d'un devis (SENT une fois envoyé, ACCEPTED / REJECTED selon la réponse du client). N'envoie aucun e-mail.",
  { id: z.string(), status: z.enum(QUOTE_STATUSES) },
  ({ id, status }, userId) => {
    if (!get(`SELECT id FROM quote WHERE id = ? AND userId = ?`, id, userId)) throw new Error("Devis introuvable")
    update("quote", id, { status, updatedAt: nowIso() })
    return formatQuote(loadQuote(id))
  },
)

tool(
  server,
  "set_invoice_status",
  "Change le statut d'une facture (ex. SENT une fois envoyée, PAID une fois payée, CANCELLED). Sortir du brouillon attribue le numéro définitif ; une facture émise ne redevient pas brouillon. N'envoie aucun e-mail. PAID renseigne la date de paiement.",
  { id: z.string(), status: z.enum(INVOICE_STATUSES) },
  ({ id, status }, userId) => {
    const current = requireInvoice(id, userId)
    if (current.status !== "DRAFT" && status === "DRAFT") {
      throw new Error("Une facture émise ne peut pas repasser en brouillon : créer un avoir pour l'annuler.")
    }
    if (current.status === "CANCELLED" && status === "PAID") {
      throw new Error("Facture annulée : la remettre d'abord en SENT avant de la marquer payée.")
    }
    if (current.status === "DRAFT" && status !== "DRAFT") requireSimpleVat(loadInvoice(id))
    transaction(() => {
      // Émission d'un brouillon : numéro définitif suivant de la série.
      const number =
        current.status === "DRAFT" && status !== "DRAFT"
          ? definitiveInvoiceNumber(current.type, current.issuedAt, userId, id)
          : current.number
      run(
        `UPDATE invoice SET number = ?, status = ?, paidAt = ?, updatedAt = ? WHERE id = ?`,
        number,
        status,
        status === "PAID" ? (current.paidAt ?? localDayIso()) : null,
        nowIso(),
        id,
      )
    })
    return formatInvoice(loadInvoice(id))
  },
)

tool(
  server,
  "revenue_summary",
  "Synthèse : encaissé, acomptes encaissés, en attente (SENT/OVERDUE) et brouillons. Montants HT, sauf « en attente », TTC.",
  {},
  (_a, userId) => {
    const invoices = all<{ id: string }>(`SELECT id FROM invoice WHERE userId = ?`, userId).map((i) => loadInvoice(i.id))
    const sum = { paid: 0, depositsPaid: 0, pending: 0, drafts: 0 }
    for (const inv of invoices) {
      const total = lineTotal(inv.lines)
      if (inv.status === "PAID") sum[inv.type === "DEPOSIT" ? "depositsPaid" : "paid"] += total
      else if (inv.status === "SENT" || inv.status === "OVERDUE") sum.pending += vatTotals(inv.lines).ttc
      else if (inv.status === "DRAFT") sum.drafts += total
    }
    return sum
  },
)

// Cahiers des charges
//
// Le contenu est échangé en Markdown (titres, listes, cases à cocher, tableaux).
// Une écriture remet `content` (blocs BlockNote de l'éditeur) à null : l'éditeur
// reconstruit les blocs depuis le Markdown à la prochaine ouverture.

/** Le devis et la facture rattachés doivent appartenir au même contact. */
function checkSpecificationLinks(
  userId: string,
  contactId: string,
  links: { quoteId?: string | null; invoiceId?: string | null },
) {
  if (links.quoteId && !get(`SELECT id FROM quote WHERE id = ? AND userId = ? AND contactId = ?`, links.quoteId, userId, contactId)) {
    throw new Error("Devis introuvable pour ce contact")
  }
  if (links.invoiceId && !get(`SELECT id FROM invoice WHERE id = ? AND userId = ? AND contactId = ?`, links.invoiceId, userId, contactId)) {
    throw new Error("Facture introuvable pour ce contact")
  }
}

const specWithMarkdown = (id: string) => {
  const s = get<Row>(`${SPEC_SUMMARY_SQL} WHERE s.id = ?`, id)!
  return { ...formatSpecificationSummary(s), markdown: s.markdown as string }
}

tool(
  server,
  "list_specifications",
  "Liste les cahiers des charges (sans leur contenu), filtrables par contact, devis ou facture.",
  {
    contactId: z.string().optional(),
    quoteId: z.string().optional(),
    invoiceId: z.string().optional(),
  },
  ({ contactId, quoteId, invoiceId }, userId) => {
    const where = ["s.userId = ?"]
    const params: Param[] = [userId]
    if (contactId) {
      where.push("s.contactId = ?")
      params.push(contactId)
    }
    if (quoteId) {
      where.push("s.quoteId = ?")
      params.push(quoteId)
    }
    if (invoiceId) {
      where.push("s.invoiceId = ?")
      params.push(invoiceId)
    }
    return all<Row>(`${SPEC_SUMMARY_SQL} WHERE ${where.join(" AND ")} ORDER BY s.updatedAt DESC`, ...params).map(
      formatSpecificationSummary,
    )
  },
)

tool(
  server,
  "get_specification",
  "Lit un cahier des charges : titre, liens devis/facture et contenu en Markdown.",
  { id: z.string() },
  ({ id }, userId) => {
    if (!get(`SELECT id FROM specification WHERE id = ? AND userId = ?`, id, userId)) {
      throw new Error("Cahier des charges introuvable")
    }
    return specWithMarkdown(id)
  },
)

tool(
  server,
  "create_specification",
  "Crée un cahier des charges pour un contact, éventuellement rattaché à un de ses devis et/ou factures. Contenu en Markdown (le titre du document est le champ title : ne pas le répéter en « # » dans le Markdown).",
  {
    contactId: z.string(),
    title: z.string().min(1),
    markdown: z.string().default(""),
    quoteId: z.string().optional(),
    invoiceId: z.string().optional(),
  },
  (a, userId) => {
    requireContact(a.contactId, userId)
    checkSpecificationLinks(userId, a.contactId, a)
    const id = newId()
    const now = nowIso()
    insert("specification", {
      id,
      title: a.title.trim(),
      markdown: a.markdown,
      contactId: a.contactId,
      quoteId: a.quoteId ?? null,
      invoiceId: a.invoiceId ?? null,
      userId,
      createdAt: now,
      updatedAt: now,
    })
    return specWithMarkdown(id)
  },
)

tool(
  server,
  "update_specification",
  "Modifie un cahier des charges : titre, contenu Markdown (remplacé, ou ajouté à la fin avec mode=append), liens devis/facture (null pour détacher). Écrase les modifications non enregistrées d'un éditeur ouvert sur ce document.",
  {
    id: z.string(),
    title: z.string().min(1).optional(),
    markdown: z.string().optional(),
    mode: z.enum(["replace", "append"]).default("replace"),
    quoteId: z.string().nullable().optional().describe("null pour détacher le devis"),
    invoiceId: z.string().nullable().optional().describe("null pour détacher la facture"),
  },
  (a, userId) => {
    const spec = get<{ contactId: string; markdown: string }>(
      `SELECT contactId, markdown FROM specification WHERE id = ? AND userId = ?`,
      a.id,
      userId,
    )
    if (!spec) throw new Error("Cahier des charges introuvable")
    checkSpecificationLinks(userId, spec.contactId, a)

    const markdown =
      a.markdown === undefined
        ? undefined
        : a.mode === "append" && spec.markdown.trim()
          ? `${spec.markdown.trimEnd()}\n\n${a.markdown}`
          : a.markdown

    const data: Row = {
      title: a.title?.trim(),
      quoteId: a.quoteId,
      invoiceId: a.invoiceId,
      updatedAt: nowIso(),
    }
    if (markdown !== undefined) {
      data.markdown = markdown
      data.content = null
    }
    // `update` ignore les champs undefined ; null détache le devis / la facture.
    const keys = Object.keys(data).filter((k) => data[k] !== undefined)
    run(
      `UPDATE specification SET ${keys.map((k) => `"${k}" = ?`).join(", ")} WHERE id = ?`,
      ...keys.map((k) => toParam(data[k])),
      a.id,
    )
    return specWithMarkdown(a.id)
  },
)

// Tâches

tool(
  server,
  "list_tasks",
  "Liste les tâches (avec le contact associé), optionnellement par statut.",
  { status: z.enum(TASK_STATUSES).optional() },
  ({ status }, userId) => {
    const tasks = all<Row>(
      `SELECT t.*, c.type AS c_type, c.firstName AS c_firstName, c.lastName AS c_lastName, c.company AS c_company
       FROM task t JOIN contact c ON c.id = t.contactId
       WHERE t.userId = ? ${status ? "AND t.status = ?" : ""}
       ORDER BY t.dueDate IS NULL, t.dueDate ASC, t.createdAt DESC`,
      ...(status ? [userId, status] : [userId]),
    )
    return tasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      dueDate: day(t.dueDate as string | null),
      contactId: t.contactId,
      contact: contactName({
        type: t.c_type as string,
        firstName: t.c_firstName as string | null,
        lastName: t.c_lastName as string | null,
        company: t.c_company as string | null,
      }),
    }))
  },
)

tool(
  server,
  "create_task",
  "Crée une tâche liée à un contact.",
  {
    contactId: z.string(),
    title: z.string().min(1),
    description: z.string().optional(),
    dueDate: z.string().optional().describe("YYYY-MM-DD"),
  },
  (a, userId) => {
    requireContact(a.contactId, userId)
    const id = newId()
    const now = nowIso()
    insert("task", {
      id,
      title: a.title,
      description: a.description ?? null,
      status: "TODO",
      dueDate: a.dueDate ? dateIso(a.dueDate) : null,
      contactId: a.contactId,
      userId,
      createdAt: now,
      updatedAt: now,
    })
    return { id }
  },
)

tool(
  server,
  "set_task_status",
  "Change le statut d'une tâche.",
  { id: z.string(), status: z.enum(TASK_STATUSES) },
  ({ id, status }, userId) => {
    if (!get(`SELECT id FROM task WHERE id = ? AND userId = ?`, id, userId)) throw new Error("Tâche introuvable")
    update("task", id, { status, updatedAt: nowIso() })
    return { id, status }
  },
)

// ── Démarrage ────────────────────────────────────────────────────────────────

async function main() {
  await server.connect(new StdioServerTransport())
  console.error(`CRM MCP prêt (${dbPath})`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
