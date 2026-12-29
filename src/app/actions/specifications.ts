// Cahiers des charges (src-tauri/src/specs.rs).
import { call, mutate } from "@/lib/data"

export type SpecificationListItem = {
  id: string
  title: string
  quote: { id: string; number: string } | null
  invoice: { id: string; number: string } | null
  createdAt: string
  updatedAt: string
}

type SpecificationLinks = {
  quoteId?: string | null
  invoiceId?: string | null
}

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

type SpecificationContentInput = {
  content: JsonValue
  markdown: string
}

type LinkOption = { id: string; number: string; title: string | null }

export type SpecificationForEditor = {
  id: string
  title: string
  content: JsonValue | null
  markdown: string
  contactId: string
  quoteId: string | null
  invoiceId: string | null
  userId: string
  createdAt: string
  updatedAt: string
  contact: {
    id: string
    firstName: string | null
    lastName: string | null
    company: string | null
    quotes: LinkOption[]
    invoices: LinkOption[]
  }
}

export async function getContactSpecifications(contactId: string): Promise<SpecificationListItem[]> {
  return call<SpecificationListItem[]>("get_contact_specifications", { contactId })
}

export async function getLinkedSpecifications(
  link: { quoteId: string } | { invoiceId: string }
): Promise<SpecificationListItem[]> {
  return call<SpecificationListItem[]>("get_linked_specifications", { link })
}

export async function getSpecificationForEditor(id: string) {
  return call<SpecificationForEditor | null>("get_specification_for_editor", { id })
}

export async function createSpecification(
  contactId: string,
  data: { title?: string } & SpecificationLinks = {}
) {
  return mutate<{ id: string }>("create_specification", { contactId, data })
}

// Enregistrement automatique de l'éditeur : pas de rafraîchissement de la page.
export async function updateSpecificationContent(id: string, data: SpecificationContentInput) {
  return call<{ updatedAt: string }>("update_specification_content", { id, data })
}

export async function updateSpecificationDetails(id: string, data: { title?: string } & SpecificationLinks) {
  return mutate<{ updatedAt: string }>("update_specification_details", { id, data })
}

export async function deleteSpecification(id: string) {
  await mutate("delete_specification", { id })
}
