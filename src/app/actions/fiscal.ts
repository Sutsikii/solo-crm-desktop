// Suivi fiscal (src-tauri/src/misc.rs).
import { call, mutate } from "@/lib/data"

type FiscalSettingsInput = {
  declarationFrequency: "MONTHLY" | "QUARTERLY"
  cotisationRate: number
  activityType: string
  versementLiberatoire: boolean
  artisan: boolean
}

export type FiscalSettings = {
  id: string
  declarationFrequency: string
  cotisationRate: number
  activityType: string
  /** 0 ou 1 (SQLite) */
  versementLiberatoire?: number | boolean
  artisan?: number | boolean
  userId: string
  createdAt: string
  updatedAt: string
}

export async function getFiscalSettings() {
  return call<FiscalSettings | null>("get_fiscal_settings")
}

export async function upsertFiscalSettings(data: FiscalSettingsInput) {
  await mutate("upsert_fiscal_settings", { data })
}

export async function getPaidInvoiceEntries(year: number) {
  return call<
    {
      id: string
      activityDate: string
      amount: string
      description: string
      invoiceNumber: string
      invoiceType: string
      contactId: string
      contactName: string | null
    }[]
  >("get_paid_invoice_entries", { year })
}

export async function getAvailableYears() {
  return call<number[]>("get_available_years")
}

export type YearTotal = { year: number; total: number; count: number }

/** CA encaissé et nombre de factures payées par année, de la plus récente à la plus ancienne. */
export async function getYearlyTotals() {
  return call<YearTotal[]>("get_yearly_totals")
}
