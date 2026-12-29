import { render } from "@react-email/render"
import { CustomSendTemplate } from "../emails/custom-send"
import { resolveEmailDraft } from "./email-draft"

// Imports relatifs : ce fichier est aussi chargé par le serveur MCP (mcp/server.ts).

/** Rend l'e-mail avec le gabarit commun (même décor que les mails de facture/devis). */
export async function renderCustomMailHtml(subject: string, body: string, sender: string) {
  return render(CustomSendTemplate({ subject, body, sender }))
}

export async function resolveCustomMail(draft: { subject: string; body: string }, sender: string) {
  const { subject, body } = resolveEmailDraft(draft, { subject: "", body: "" })
  if (!subject) throw new Error("L'objet est obligatoire")
  if (!body) throw new Error("Le message est vide")
  return { subject, body, html: await renderCustomMailHtml(subject, body, sender) }
}
