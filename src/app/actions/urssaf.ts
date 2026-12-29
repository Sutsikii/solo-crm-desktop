// Déclarations URSSAF marquées comme faites (src-tauri/src/declarations.rs).
import { call, mutate } from "@/lib/data"
import { trackedYears, trackPeriods, type Frequency, type UrssafDeclaration, type UrssafSettings } from "@/lib/urssaf-declarations"
import { getAvailableYears, getFiscalSettings, getPaidInvoiceEntries, type FiscalSettings } from "./fiscal"

export async function getUrssafDeclarations() {
  return call<UrssafDeclaration[]>("get_urssaf_declarations")
}

/** Marque une période comme déclarée, ou corrige ce qui avait été noté. */
export async function saveUrssafDeclaration(data: {
  frequency: Frequency
  year: number
  period: number
  declaredAt: string
  revenue: number
  amount: number
}) {
  await mutate("save_urssaf_declaration", { data })
}

/** La période redevient à déclarer. */
export async function deleteUrssafDeclaration(id: string) {
  await mutate("delete_urssaf_declaration", { id })
}

/** Réglages de déclaration, avec les valeurs par défaut tant que rien n'est saisi. */
export function toUrssafSettings(settings: FiscalSettings | null) {
  return {
    declarationFrequency: settings?.declarationFrequency === "QUARTERLY" ? ("QUARTERLY" as const) : ("MONTHLY" as const),
    activityType: settings?.activityType ?? "SERVICES",
    versementLiberatoire: Boolean(settings?.versementLiberatoire),
    artisan: Boolean(settings?.artisan),
  } satisfies UrssafSettings
}

/** Périodes de déclaration et leur état ; `recentOnly` : année en cours et précédente. */
export async function getTrackedPeriods({ recentOnly = false } = {}) {
  const [rawSettings, available, declarations] = await Promise.all([
    getFiscalSettings(),
    getAvailableYears(),
    getUrssafDeclarations(),
  ])
  const settings = toUrssafSettings(rawSettings)
  const currentYear = new Date().getFullYear()
  const years = trackedYears(available, currentYear).filter((y) => !recentOnly || y >= currentYear - 1)
  const lists = await Promise.all(years.map((y) => getPaidInvoiceEntries(y)))
  // Installation neuve : pas d'échéance inventée tant que rien n'est réglé ni encaissé.
  if (!rawSettings && lists.every((l) => l.length === 0)) return { settings, periods: [] }
  return { settings, periods: years.flatMap((y, i) => trackPeriods(settings, y, lists[i], declarations)) }
}
