// Fil d'activité du tableau de bord (src-tauri/src/misc.rs).
import { call } from "@/lib/data"

export type ActivityKind =
  | "CONTACT_CREATED"
  | "STATUS_CHANGE"
  | "NOTE"
  | "EMAIL_SENT"
  | "EMAIL_RECEIVED"
  | "QUOTE_CREATED"
  | "QUOTE_STATUS"
  | "INVOICE_CREATED"
  | "INVOICE_PAID"

export type ActivityItem = {
  id: string
  /** Identifiant de l'événement de contact, s'il en est un (supprimable). */
  eventId?: string | null
  kind: ActivityKind
  at: string
  contactName: string
  detail: string | null
  amount: number | null
  fromStatus: string | null
  toStatus: string | null
  href: string
}

/**
 * Fil d'activité du compte : événements des contacts, devis et factures créés,
 * factures payées. Fusionné et trié du plus récent au plus ancien.
 */
export async function getRecentActivity(limit = 10): Promise<ActivityItem[]> {
  return call<ActivityItem[]>("get_recent_activity", { limit })
}
