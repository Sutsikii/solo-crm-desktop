/**
 * Mention du statut sur les devis et factures. Depuis la loi du 14 février 2022,
 * un micro-entrepreneur doit faire figurer « Entrepreneur individuel » ou « EI »
 * à côté de son nom : « Auto-entrepreneur » seul ne suffit pas.
 */
export function legalFormLabel(legalForm: string | null | undefined): string {
  const value = (legalForm ?? "").trim()
  if (!value || /auto|micro/i.test(value)) return "Entrepreneur individuel (EI)"
  return value
}
