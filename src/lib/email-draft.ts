/** Objet et texte personnalisés saisis dans l'aperçu avant envoi. */
export type EmailDraft = { subject?: string; body?: string }

const MAX_SUBJECT = 200
const MAX_BODY = 5000

/** Nettoie la saisie : pas de retour à la ligne dans l'objet (injection d'en-têtes), longueurs bornées, défauts si vide. */
export function resolveEmailDraft(draft: EmailDraft | undefined, defaults: { subject: string; body: string }) {
  const subject = (draft?.subject ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, MAX_SUBJECT)
  const body = (draft?.body ?? "").trim().slice(0, MAX_BODY)
  return {
    subject: subject || defaults.subject,
    body: body || defaults.body,
  }
}
