// Documents des contacts, stockés dans le dossier de données de l'application
// (src-tauri/src/specs.rs).
import { call, mutate } from "@/lib/data"

export type DocumentItem = {
  id: string
  name: string
  size: number
  contentType: string
  createdAt: string
}

export async function getContactDocuments(contactId: string): Promise<DocumentItem[]> {
  return call<DocumentItem[]>("get_contact_documents", { contactId })
}

/** Contenu brut d'un document. */
export async function readDocument(documentId: string): Promise<Uint8Array> {
  const buffer = await call<ArrayBuffer>("read_document", { documentId })
  return new Uint8Array(buffer)
}

export async function getDocumentForViewer(documentId: string) {
  const doc = await call<{
    id: string
    name: string
    contentType: string
    contact: { id: string; firstName: string | null; lastName: string | null; company: string | null }
  } | null>("get_document_for_viewer", { documentId })
  if (!doc) return null
  // Équivalent de l'URL présignée MinIO : une URL locale (blob) vers le fichier.
  const bytes = await readDocument(documentId)
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: doc.contentType }))
  return { ...doc, url }
}

export async function deleteContactDocument(documentId: string): Promise<void> {
  await mutate("delete_contact_document", { documentId })
}
