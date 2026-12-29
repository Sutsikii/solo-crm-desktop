import { dayKey } from "./quote-terms"

/** Entrée en vigueur du livre TVA du CIBS (ordonnance n° 2026-671 du 27 juillet 2026). */
export const CIBS_START = "2027-01-01"

/**
 * Mention de franchise en base de TVA d'une facture, d'un avoir ou d'un devis,
 * selon sa date d'émission : l'article 293 B du CGI devient l'article L. 233-3
 * du CIBS au 1er janvier 2027. Une pièce plus ancienne garde sa mention
 * d'origine, même si son PDF est régénéré ensuite.
 */
export function vatFranchiseMention(issuedAt: string | Date): string {
  // Champ date vidé dans un formulaire : la mention du jour.
  return dayKey(issuedAt || new Date()) >= CIBS_START
    ? "TVA non applicable, art. L. 233-3 du CIBS"
    : "TVA non applicable, art. 293 B du CGI"
}
