// Échéances URSSAF affichées dans le calendrier, avec le CA à déclarer et les
// cotisations estimées (mêmes calculs que la page Suivi fiscal).
import type { SerializedCalendarEvent } from "@/app/actions/calendar"
import type { TrackedPeriod } from "./urssaf-declarations"
import { cotisationRateAt, formatRate } from "./urssaf-rates"

function eur(n: number): string {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(n)
}

function localKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

function frDate(key: string): string {
  return key.slice(0, 10).split("-").reverse().join("/")
}

function subtitleOf(p: TrackedPeriod, settings: { activityType: string; versementLiberatoire?: boolean }): string {
  if (p.declaration) {
    const done = `Déclarée le ${frDate(p.declaration.declaredAt)} : ${eur(p.declaration.revenue)} · payé ${eur(p.declaration.amount)}`
    return p.revenueChanged ? `${done}. Le CA est maintenant de ${eur(p.brut)}` : done
  }
  // Sans encaissement, on affiche le taux en vigueur au début de la période.
  const start = new Date(p.year, p.frequency === "MONTHLY" ? p.period - 1 : (p.period - 1) * 3, 1)
  const rates = p.rates.length ? p.rates : [cotisationRateAt(settings.activityType, start)]
  const extra = settings.versementLiberatoire ? ", CFP et impôt" : " et CFP"
  const amounts = `${eur(p.brut)} · à payer ≈ ${eur(p.urssaf)} (cotisations ${rates.map(formatRate).join(" / ")}${extra})`
  switch (p.status) {
    case "LATE":
      return `En retard, à déclarer : ${amounts}`
    case "TO_DECLARE":
      return `À déclarer : ${amounts}`
    case "PAST":
      return `Échéance passée, non marquée comme déclarée : ${amounts}`
    default:
      return `Période en cours, à ce jour : ${amounts}`
  }
}

/** Un événement par période de déclaration. */
export function buildUrssafEvents(
  settings: { activityType: string; versementLiberatoire?: boolean },
  periods: TrackedPeriod[]
): SerializedCalendarEvent[] {
  return periods.map((p) => {
    const monthly = p.frequency === "MONTHLY"
    return {
      id: `urssaf-${p.year}-${monthly ? "m" : "t"}${p.period}`,
      type: "urssaf" as const,
      title: `URSSAF · CA ${monthly ? "de" : "du"} ${p.shortLabel}`,
      subtitle: subtitleOf(p, settings),
      date: localKey(p.deadline),
      href: `/dashboard/administratif/fiscal?year=${p.year}`,
      urssaf: p,
    }
  })
}
