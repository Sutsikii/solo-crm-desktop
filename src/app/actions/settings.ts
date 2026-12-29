// Paramètres de l'entreprise (src-tauri/src/misc.rs).
import { call, mutate } from "@/lib/data"

export type CompanySettingsData = {
  name?: string
  legalForm?: string
  siret?: string
  vatNumber?: string
  address?: string
  postalCode?: string
  city?: string
  phone?: string
  email?: string
  website?: string
  defaultDepositRate?: number | null
  iban?: string
  bic?: string
  bankName?: string
  /** Validité par défaut des nouveaux devis, en jours (30 si vide). */
  quoteValidityDays?: number | null
  /** Conditions de paiement reprises sur les nouveaux devis. */
  quotePaymentTerms?: string
  /** TVA facturée à partir de ce jour ; vide = franchise en base. */
  vatSince?: string | null
  /** Taux de TVA proposé sur les lignes (20 si vide). */
  defaultVatRate?: number | null
  /** Option pour le paiement de la TVA d'après les débits. */
  vatOnDebits?: boolean
}

export type CompanySettings = {
  [K in keyof CompanySettingsData]-?: Exclude<CompanySettingsData[K], undefined> | null
} & { id: string; userId: string; createdAt: string; updatedAt: string }

export async function getCompanySettings() {
  return call<CompanySettings | null>("get_company_settings")
}

export async function upsertCompanySettings(data: CompanySettingsData) {
  await mutate("upsert_company_settings", { data })
}
