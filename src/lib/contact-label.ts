/** Nom affiché d'un contact : société, sinon prénom et nom, sinon e-mail. */
export function contactLabel(c: {
  company: string | null
  firstName: string | null
  lastName: string | null
  email: string | null
}) {
  return c.company || [c.firstName, c.lastName].filter(Boolean).join(" ") || c.email || "Contact"
}
