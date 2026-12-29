// Format de la sauvegarde JSON complète (admin > Base de données). La lecture et
// la restauration sont faites côté Rust (src-tauri/src/admin.rs), et
// acceptent aussi les fichiers de l'app web (formats 1 et 2).

export const SNAPSHOT_VERSION = 8
export const SNAPSHOT_APP = "next-crm"

export const MODEL_KEYS = [
  "user",
  "verification",
  "session",
  "account",
  "companySettings",
  "fiscalSettings",
  "contact",
  "product",
  "contactEvent",
  "contactDocument",
  "task",
  "quote",
  "quoteLine",
  "recurringInvoice",
  "recurringInvoiceLine",
  "invoice",
  "invoiceLine",
  "specification",
  "emailLog",
  "receivedEmail",
  "calendarReminder",
  "revenueEntry",
  "externalReceipt",
  "expense",
  "urssafDeclaration",
  "boardProject",
  "boardColumn",
  "boardCard",
] as const

export type SnapshotModel = (typeof MODEL_KEYS)[number]

export type Snapshot = {
  version: number
  app: string
  exportedAt: string
  tables: Record<SnapshotModel, Record<string, unknown>[]>
}

export type Counts = Record<SnapshotModel, number>

/** Premier format complet : les suivants ne font qu'ajouter des tables qui n'existaient pas avant (dépenses, factures récurrentes, déclarations URSSAF, tableau d'idées). */
const FIRST_COMPLETE_VERSION = 3

/** Fichier exporté par une version qui oubliait des données (avant la v3 du format). */
export function isIncompleteSnapshot(jsonText: string): boolean {
  try {
    const version = (JSON.parse(jsonText) as { version?: unknown }).version
    return typeof version === "number" && version < FIRST_COMPLETE_VERSION
  } catch {
    return false // fichier illisible : l'import le dira
  }
}
