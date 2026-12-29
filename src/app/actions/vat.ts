// Régime de TVA proposé pour un document (src-tauri/src/vat.rs).
import { call } from "@/lib/data"
import type { VatTreatment } from "@/lib/vat"

export type VatSuggestion = {
  treatment: VatTreatment
  /** Points à vérifier (n° de TVA manquant, déclarations…). */
  notes: string[]
  /** Client professionnel (société). */
  business: boolean
  /** Taux par défaut des paramètres. */
  defaultRate: number
}

export async function suggestVat(contactId: string, nature: string, issuedAt: string) {
  return call<VatSuggestion>("suggest_vat", { contactId, nature, issuedAt })
}
