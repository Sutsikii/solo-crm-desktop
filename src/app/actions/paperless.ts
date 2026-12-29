// Synchronisation avec Paperless-ngx (src-tauri/src/paperless.rs).
import { call, headerValue } from "@/lib/data"
import type { InvoiceIssuer } from "@/app/actions/invoices"

export type PaperlessStatus = {
  configured: boolean
  /** Documents présents dans Paperless et à jour. */
  synced: number
  /** PDF en file d'attente (Paperless injoignable, ou envoi en cours). */
  queued: number
  /** Documents dont le PDF reste à générer. */
  toRender: number
  errors: string[]
  /** Suppressions en masse en attente de confirmation. */
  heldDeletions: number
  lastRun: string | null
  lastError: string | null
}

export type PendingDocument = {
  kind: "INVOICE" | "QUOTE"
  id: string
  fingerprint: string
  // Ligne brute de la base (facture ou devis) avec ses lignes et son contact.
  document: Record<string, unknown> & { number: string; contact: Record<string, unknown> }
}

export async function getPaperlessStatus() {
  return call<PaperlessStatus>("paperless_status")
}

export async function getPaperlessPending(limit = 5) {
  return call<{ items: PendingDocument[]; remaining: number; issuer: InvoiceIssuer }>("paperless_pending", { limit })
}

/** Remet le PDF à la file d'envoi. false : le document a changé pendant le rendu. */
export async function submitPaperlessPdf(doc: PendingDocument, pdf: Uint8Array) {
  return call<boolean>("paperless_submit", pdf, {
    headers: { "x-kind": doc.kind, "x-id": headerValue(doc.id), "x-fingerprint": doc.fingerprint },
  })
}

export async function reportPaperlessError(number: string, error: string) {
  await call("paperless_report_error", { number, error })
}

/** Vérifie l'adresse et le jeton (le jeton enregistré si `token` est vide). */
export async function testPaperless(url: string, token?: string) {
  return call<{ documents: number; version: string | null }>("paperless_test", { url, token: token || null })
}

export async function syncPaperlessNow() {
  await call("paperless_sync_now")
}

/** Suppressions en masse : `true` = supprimer aussi dans Paperless, `false` = les y garder. */
export async function resolvePaperlessDeletions(remove: boolean) {
  await call("paperless_resolve_deletions", { delete: remove })
}

// ── Recherche dans Paperless (src-tauri/src/paperless_search.rs) ────────────

export type PaperlessFacet = { id: number; name: string; count: number; color: string | null }

export type PaperlessFacets = {
  correspondents: PaperlessFacet[]
  documentTypes: PaperlessFacet[]
  tags: PaperlessFacet[]
  /** Adresse de Paperless (lien « Ouvrir Paperless »). */
  webUrl: string
}

export type PaperlessDocument = {
  id: number
  title: string
  correspondent: string | null
  documentType: string | null
  tags: { name: string; color: string | null }[]
  /** AAAA-MM-JJ */
  created: string | null
  pageCount: number | null
  fileName: string | null
  mimeType: string | null
  asn: number | null
  /** Extrait, avec les mots trouvés marqués `match`. */
  excerpt: { text: string; match: boolean }[]
  score: number | null
  /** Page du document dans l'interface web de Paperless. */
  webUrl: string
}

export type PaperlessSearch = {
  query?: string
  correspondent?: number | null
  documentType?: number | null
  tag?: number | null
  from?: string | null
  to?: string | null
  page?: number
}

export type PaperlessResults = { count: number; page: number; pageSize: number; hasMore: boolean; results: PaperlessDocument[] }

/** Paperless configuré dans les Paramètres (adresse + jeton). */
export async function isPaperlessEnabled() {
  return call<boolean>("paperless_enabled")
}

export async function getPaperlessFacets() {
  return call<PaperlessFacets>("paperless_facets")
}

export async function searchPaperless(search: PaperlessSearch) {
  return call<PaperlessResults>("paperless_search", {
    query: search.query || null,
    correspondent: search.correspondent ?? null,
    documentType: search.documentType ?? null,
    tag: search.tag ?? null,
    from: search.from || null,
    to: search.to || null,
    page: search.page ?? 1,
  })
}

const thumbs = new Map<number, Promise<string>>()

/** URL (blob) de la vignette, gardée pour la session. */
export function paperlessThumbnail(id: number) {
  let url = thumbs.get(id)
  if (!url) {
    url = call<ArrayBuffer>("paperless_thumbnail", { id }).then((b) => URL.createObjectURL(new Blob([b])))
    url.catch(() => thumbs.delete(id))
    thumbs.set(id, url)
  }
  return url
}

/** Fichier du document : version archivée (PDF) pour l'aperçu, ou l'original. */
export async function paperlessFile(id: number, original = false) {
  const bytes = new Uint8Array(await call<ArrayBuffer>("paperless_file", { id, original }))
  return bytes
}

/** Type du fichier reçu : PDF reconnu à sa signature, sinon celui de Paperless. */
export function paperlessMime(bytes: Uint8Array, fallback: string | null) {
  const pdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
  return pdf ? "application/pdf" : fallback || "application/octet-stream"
}

// ── Envoi depuis l'onglet ───────────────────────────────────────────────────

export type PaperlessUpload = {
  title?: string
  correspondent?: number | null
  documentType?: number | null
  tags?: number[]
  /** AAAA-MM-JJ ; vide = date lue par Paperless dans le document. */
  created?: string | null
}

/** Envoie un fichier ; renvoie l'id de la tâche de traitement (OCR, classement). */
export async function uploadToPaperless(file: File, meta: PaperlessUpload) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const headers: Record<string, string> = { "x-file-name": headerValue(file.name) }
  if (meta.title?.trim()) headers["x-title"] = headerValue(meta.title.trim())
  if (meta.correspondent) headers["x-correspondent"] = String(meta.correspondent)
  if (meta.documentType) headers["x-document-type"] = String(meta.documentType)
  if (meta.tags?.length) headers["x-tags"] = meta.tags.join(",")
  if (meta.created) headers["x-created"] = meta.created
  return call<string>("paperless_upload", bytes, { headers })
}

export type PaperlessTaskStatus =
  | { status: "pending" }
  | { status: "done"; documentId: number }
  | { status: "failed"; error: string }

export async function getPaperlessTask(taskId: string) {
  return call<PaperlessTaskStatus>("paperless_task_status", { taskId })
}

export async function getPaperlessDocument(id: number) {
  return call<PaperlessDocument>("paperless_document", { id })
}

/** Supprime le document de Paperless (corbeille de Paperless, récupérable). */
export async function deletePaperlessDocument(id: number) {
  await call("paperless_delete", { id })
}
