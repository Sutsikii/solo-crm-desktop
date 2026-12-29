// Contacts : commandes Rust (src-tauri/src/contacts.rs). Même API que les
// server actions de l'app web ; les dates sont des chaînes ISO.
import { call, mutate } from "@/lib/data"
import type { ContactStatus, ContactType } from "@/lib/enums"

export type Contact = {
  id: string
  type: ContactType
  firstName: string | null
  lastName: string | null
  email: string | null
  phone: string | null
  company: string | null
  address: string | null
  postalCode?: string | null
  city?: string | null
  country?: string | null
  siren?: string | null
  vatNumber?: string | null
  notes: string | null
  status: ContactStatus
  code: string | null
  userId: string
  createdAt: string
  updatedAt: string
}

export type ContactEventItem = {
  id: string
  type: "NOTE" | "STATUS_CHANGE" | "CREATED" | "EMAIL_SENT" | "EMAIL_RECEIVED"
  content: string | null
  fromStatus: ContactStatus | null
  toStatus: ContactStatus | null
  createdAt: string
  userName: string
}

function formToObject(formData: FormData) {
  const out: Record<string, string> = {}
  formData.forEach((value, key) => {
    if (typeof value === "string" && !(key in out)) out[key] = value
  })
  return out
}

export async function createContact(formData: FormData) {
  await mutate("create_contact", { form: formToObject(formData) })
}

export async function getRecentContacts() {
  return call<Contact[]>("get_recent_contacts")
}

export async function getContactById(id: string) {
  return call<(Contact & { events: ContactEventItem[]; hasMoreEvents: boolean }) | null>("get_contact_by_id", { id })
}

export async function loadMoreContactEvents(contactId: string, skip: number) {
  return call<{ events: ContactEventItem[]; hasMore: boolean }>("load_more_contact_events", { contactId, skip })
}

export async function getAllContacts(type?: ContactType) {
  return call<Contact[]>("get_all_contacts", { kind: type ?? null })
}

export async function updateContact(id: string, formData: FormData) {
  await mutate("update_contact", { id, form: formToObject(formData) })
}

export async function addContactNote(contactId: string, content: string) {
  await mutate("add_contact_note", { contactId, content })
}

/** Supprime une activité de la frise d'un contact (note, e-mail, statut). */
export async function deleteContactEvent(id: string) {
  await mutate("delete_contact_event", { id })
}

export async function deleteContact(id: string) {
  await mutate("delete_contact", { id })
}

export type SireneCompany = {
  siren: string
  company: string | null
  address: string | null
  postalCode: string | null
  city: string | null
  country: string | null
  /** false : entreprise cessée. */
  active: boolean
}

/** Annuaire des entreprises (API publique) : null si le SIREN est inconnu. */
export async function lookupSiren(siren: string) {
  return call<SireneCompany | null>("lookup_siren", { siren })
}
