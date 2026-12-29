// Carte « Premiers pas » du tableau de bord, sur une installation neuve.
export type FirstStep = { title: string; hint: string; href: string; done: boolean }

/** Étapes de réglage, ou rien dès que l'entreprise et la fiscalité sont renseignées (la messagerie est facultative). */
export function firstSteps(state: { companyName?: string | null; siret?: string | null; fiscalSaved: boolean; mailReady: boolean }): FirstStep[] {
  const company = Boolean(state.companyName?.trim() && state.siret?.trim())
  if (company && state.fiscalSaved) return []
  return [
    {
      title: "Renseigner votre entreprise",
      hint: "Nom, SIRET et adresse : obligatoires sur vos devis et factures.",
      href: "/dashboard/settings?tab=general",
      done: company,
    },
    {
      title: "Choisir votre activité et votre rythme de déclaration",
      hint: "Pour calculer vos cotisations et vous rappeler les échéances URSSAF.",
      href: "/dashboard/settings?tab=fiscal",
      done: state.fiscalSaved,
    },
    {
      title: "Connecter votre messagerie Gmail",
      hint: "Facultatif : pour envoyer vos documents et retrouver les échanges avec vos contacts.",
      href: "/dashboard/settings?tab=mail",
      done: state.mailReady,
    },
  ]
}
