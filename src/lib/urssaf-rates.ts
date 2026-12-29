// Taux de cotisations sociales du micro-entrepreneur (régime micro-social),
// en % du chiffre d'affaires encaissé, par date d'effet. Un encaissement est
// soumis au taux en vigueur le jour où il est encaissé : une même année peut
// donc avoir deux taux (ex. BNC 2024 : 21,1 % puis 23,1 % au 1er juillet).
//
// S'y ajoutent, sur la même déclaration : la contribution à la formation
// professionnelle (CFP) et, sur option, le versement libératoire de l'impôt
// sur le revenu (voir urssafRatesAt). L'Urssaf arrondit chaque montant à
// l'euro le plus proche sur chaque déclaration.
// Sources (vérifiées le 18/12/2026) : article D613-4 du Code de la sécurité
// sociale ; décret n° 2024-484 du 30/05/2024 ; service-public.gouv.fr F36232 ;
// barèmes IPP « Cotisations du régime des auto-entrepreneurs » (2009 à 2025).
// Avant 2009, le régime n'existait pas : on applique le premier taux connu.
// CFP : art. L6331-48 du Code du travail (commerçants 0,1 %, artisans 0,3 %,
// libéraux 0,2 %). Versement libératoire : art. 151-0 du CGI (1 %, 1,7 %, 2,2 %).
// Les taux sont dans src/shared/fiscal-rules.json, partagé avec Rust (src-tauri/src/urssaf.rs).

import rules from "../shared/fiscal-rules.json"

export type RateActivity = "SALES" | "SERVICES" | "LIBERAL" | "LIBERAL_CIPAV"

type Step = { from: string; rate: number }

/** Paliers par date d'effet croissante (« AAAA-MM-JJ »), dans src/shared/fiscal-rules.json. */
const SCHEDULE: Record<RateActivity, Step[]> = rules.cotisationRates

/** Le régime micro-social (auto-entrepreneur) existe depuis le 1er janvier 2009. */
export const REGIME_START_YEAR = 2009

/** La CFP est prélevée avec les cotisations depuis le 1er janvier 2011. */
const CFP_START = rules.cfp.from

export function rateActivity(activityType: string | null | undefined): RateActivity {
  return activityType === "SALES" || activityType === "LIBERAL" || activityType === "LIBERAL_CIPAV"
    ? activityType
    : "SERVICES"
}

function dayKey(d: Date | string): string {
  // Une date seule (« 2024-07-01 ») est prise telle quelle ; sinon date locale.
  if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d
  const x = typeof d === "string" ? new Date(d) : d
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`
}

/** Taux (en %) en vigueur à la date d'encaissement donnée. */
export function cotisationRateAt(activityType: string | null | undefined, date: Date | string): number {
  const steps = SCHEDULE[rateActivity(activityType)]
  const key = dayKey(date)
  let rate = steps[0].rate
  for (const s of steps) if (s.from <= key) rate = s.rate
  return rate
}

/** Taux en vigueur aujourd'hui (en %). */
export function currentCotisationRate(activityType: string | null | undefined): number {
  return cotisationRateAt(activityType, new Date())
}

/** Taux successifs d'une année civile, avec leur date de début dans l'année. */
export function ratesOfYear(
  activityType: string | null | undefined,
  year: number
): { from: string; rate: number }[] {
  const steps = SCHEDULE[rateActivity(activityType)]
  const start = `${year}-01-01`
  const end = `${year}-12-31`
  const out = [{ from: start, rate: cotisationRateAt(activityType, start) }]
  for (const s of steps) {
    if (s.from > start && s.from <= end && s.rate !== out[out.length - 1].rate) out.push({ from: s.from, rate: s.rate })
  }
  return out
}

export function formatRate(rate: number): string {
  return `${rate.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %`
}

/** « 25,6 % » ou, quand le taux change en cours d'année, « 21,1 % puis 23,1 % (1er juil.) ». */
export function yearRateLabel(activityType: string | null | undefined, year: number): string {
  const rates = ratesOfYear(activityType, year)
  if (rates.length === 1) return formatRate(rates[0].rate)
  const fmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" })
  return rates
    .map((r, i) => (i === 0 ? formatRate(r.rate) : `${formatRate(r.rate)} dès le ${fmt.format(new Date(`${r.from}T12:00:00`))}`))
    .join(" puis ")
}

/** Réglages qui déterminent ce que l'Urssaf prélève. */
export type UrssafProfile = {
  activityType: string | null | undefined
  /** Option pour le versement libératoire de l'impôt sur le revenu. */
  versementLiberatoire?: boolean
  /** Activité artisanale (CFP à 0,3 %) plutôt que commerciale (0,1 %). */
  artisan?: boolean
}

/** Taux (en % du CA) prélevés par l'Urssaf pour un encaissement. */
export type RateSet = { cotisations: number; cfp: number; vl: number }

export function cfpRate(profile: UrssafProfile, date?: Date | string): number {
  if (date !== undefined && dayKey(date) < CFP_START) return 0
  const a = rateActivity(profile.activityType)
  if (a === "LIBERAL" || a === "LIBERAL_CIPAV") return rules.cfp.liberal
  if (a === "SERVICES") return profile.artisan ? rules.cfp.artisan : rules.cfp.services
  return rules.cfp.sales
}

export function vlRate(profile: UrssafProfile): number {
  if (!profile.versementLiberatoire) return 0
  const a = rateActivity(profile.activityType)
  const v = rules.versementLiberatoire
  return a === "SALES" ? v.sales : a === "SERVICES" ? v.services : v.liberal
}

export function urssafRatesAt(profile: UrssafProfile, date: Date | string): RateSet {
  return {
    cotisations: cotisationRateAt(profile.activityType, date),
    cfp: cfpRate(profile, date),
    vl: vlRate(profile),
  }
}

export function totalRate(r: RateSet): number {
  return Math.round((r.cotisations + r.cfp + r.vl) * 100) / 100
}
