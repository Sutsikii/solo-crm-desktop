import Link from "next/link"
import { AlertTriangle, CheckCircle2, Gauge, Info } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { activityLabel, crossingDate, projectYear, thresholdLevel, thresholdsFor } from "@/lib/micro-thresholds"

type Entry = { activityDate: string; amount: string }

function formatCurrency(n: number) {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(n)
}

function formatDate(d: Date) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(d)
}

type Level = ReturnType<typeof thresholdLevel>

const LEVEL_STYLES: Record<Level, { text: string; bar: string; icon: React.ElementType }> = {
  ok: { text: "text-green-600 dark:text-green-400", bar: "bg-green-500", icon: CheckCircle2 },
  warn: { text: "text-orange-600 dark:text-orange-400", bar: "bg-orange-500", icon: AlertTriangle },
  danger: { text: "text-red-600 dark:text-red-400", bar: "bg-red-500", icon: AlertTriangle },
}

export function MicroThresholdGauge({
  year,
  entries,
  previousYearTotal,
  activityType,
}: {
  year: number
  /** Encaissements de l'année, triés par date croissante */
  entries: Entry[]
  /** CA encaissé de l'année précédente (règle des deux années consécutives) */
  previousYearTotal: number
  activityType: string
}) {
  const { values: t, exact } = thresholdsFor(year, activityType)
  const total = entries.reduce((s, e) => s + parseFloat(e.amount), 0)

  // ── Projection linéaire sur l'année au rythme actuel ──────────────────────
  const { isCurrentYear, isPastYear, dailyPace, projection, projectionReliable, estimatedCrossing } = projectYear(
    year,
    total,
    new Date()
  )

  // ── Jauge : échelle sur le plafond, ou la projection si elle le dépasse ──
  const scale = Math.max(t.plafond, projection, total) * 1.02
  const pct = (n: number) => `${Math.min(100, Math.max(0, (n / scale) * 100))}%`

  const level: Level = thresholdLevel(t, total, projection)
  const style = LEVEL_STYLES[level]

  // ── Messages ──────────────────────────────────────────────────────────────
  const notes: { level: Level; text: string; vat?: boolean }[] = []

  const tvaMajoreCrossed = crossingDate(entries, t.tvaMajore)
  const tvaCrossed = crossingDate(entries, t.tva)
  const plafondCrossed = crossingDate(entries, t.plafond)

  if (previousYearTotal > t.tva) {
    notes.push({
      level: "warn",
      text: `CA ${year - 1} (${formatCurrency(previousYearTotal)}) au-dessus du seuil de franchise : la franchise en base de TVA ne s'applique plus en ${year}.`,
      vat: true,
    })
  }

  if (tvaMajoreCrossed) {
    notes.push({
      level: "danger",
      text: `Seuil majoré de TVA dépassé le ${formatDate(tvaMajoreCrossed)} : TVA due dès ce jour, à facturer sur toutes les factures suivantes.`,
      vat: true,
    })
  } else if (tvaCrossed) {
    notes.push({
      level: "warn",
      text: `Seuil de franchise TVA dépassé le ${formatDate(tvaCrossed)} : TVA à facturer à partir du 1er janvier ${year + 1}, ou dès que le CA dépasse ${formatCurrency(t.tvaMajore)}.`,
      vat: true,
    })
  } else {
    const est = estimatedCrossing(t.tva)
    if (est) {
      notes.push({
        level: "warn",
        text: `Au rythme actuel, le seuil de franchise TVA (${formatCurrency(t.tva)}) serait atteint vers le ${formatDate(est)}.`,
      })
    }
    const estMaj = estimatedCrossing(t.tvaMajore)
    if (estMaj) {
      notes.push({
        level: "danger",
        text: `Au rythme actuel, le seuil majoré (${formatCurrency(t.tvaMajore)}) serait atteint vers le ${formatDate(estMaj)} : la TVA serait alors due immédiatement.`,
      })
    }
  }

  if (plafondCrossed) {
    notes.push(
      previousYearTotal > t.plafond
        ? {
            level: "danger",
            text: `Plafond micro dépassé deux années de suite (${year - 1} et ${year}) : sortie du régime micro-entreprise au 1er janvier ${year + 1}.`,
          }
        : {
            level: "danger",
            text: `Plafond micro dépassé le ${formatDate(plafondCrossed)}. Premier dépassement : le régime est conservé en ${year + 1}, mais un nouveau dépassement en ${year + 1} ferait sortir du régime au 1er janvier ${year + 2}.`,
          }
    )
  } else {
    const est = estimatedCrossing(t.plafond)
    if (est) {
      notes.push({
        level: "danger",
        text: `Au rythme actuel, le plafond micro (${formatCurrency(t.plafond)}) serait dépassé vers le ${formatDate(est)}.`,
      })
    }
  }

  if (notes.length === 0 && total > 0) {
    notes.push({
      level: "ok",
      text: isPastYear
        ? `Année ${year} terminée sous le seuil de franchise TVA et sous le plafond micro.`
        : `Au rythme actuel, vous restez sous le seuil de franchise TVA et sous le plafond micro en ${year}.`,
    })
  }

  const markers = [
    { value: t.tva, label: "Franchise TVA", short: "TVA" },
    { value: t.tvaMajore, label: "Seuil majoré TVA", short: "TVA maj." },
    { value: t.plafond, label: "Plafond micro", short: "Plafond" },
  ]

  return (
    <Card>
      <CardHeader className="py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <Gauge className={`size-4 ${style.text}`} />
            Plafond micro-entreprise – {year}
          </CardTitle>
          <span className="text-xs text-muted-foreground">
            {activityLabel(activityType)} ·{" "}
            <Link href="/dashboard/settings" className="underline underline-offset-2 hover:text-foreground">
              modifier
            </Link>
          </span>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="text-sm text-muted-foreground">CA encaissé</p>
            <p className="text-2xl font-semibold tabular-nums">{formatCurrency(total)}</p>
            <p className="text-xs text-muted-foreground">
              {((total / t.plafond) * 100).toFixed(0)} % du plafond
            </p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">
              {isCurrentYear ? "Projection fin d'année" : isPastYear ? "Total de l'année" : "Projection"}
            </p>
            <p className={`text-2xl font-semibold tabular-nums ${style.text}`}>
              {isPastYear || isCurrentYear ? formatCurrency(projection) : "—"}
            </p>
            <p className="text-xs text-muted-foreground">
              {isCurrentYear
                ? `Au rythme de ${formatCurrency(dailyPace * 30.4)} / mois${projectionReliable ? "" : " (peu fiable en début d'année)"}`
                : isPastYear
                  ? "Année terminée"
                  : "Année pas encore commencée"}
            </p>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Marge avant le plafond</p>
            <p className="text-2xl font-semibold tabular-nums">
              {formatCurrency(Math.max(0, t.plafond - total))}
            </p>
            <p className="text-xs text-muted-foreground">
              {total < t.tva
                ? `${formatCurrency(t.tva - total)} avant la franchise TVA`
                : total < t.tvaMajore
                  ? `${formatCurrency(t.tvaMajore - total)} avant le seuil majoré TVA`
                  : "Seuils de TVA dépassés"}
            </p>
          </div>
        </div>

        {/* Jauge */}
        <div className="pt-6 pb-8">
          <div className="relative h-4 rounded-full bg-muted overflow-visible">
            {isCurrentYear && projection > total && (
              <div
                className={`absolute inset-y-0 left-0 rounded-full opacity-25 ${style.bar}`}
                style={{ width: pct(projection) }}
                title={`Projection : ${formatCurrency(projection)}`}
              />
            )}
            <div
              className={`absolute inset-y-0 left-0 rounded-full ${style.bar}`}
              style={{ width: pct(total) }}
              title={`Encaissé : ${formatCurrency(total)}`}
            />
            {markers.map((m, i) => {
              // Les deux seuils TVA sont proches : franchise en haut (texte à gauche du
              // trait), seuil majoré en bas (texte à droite), plafond en haut.
              const below = i === 1
              const nearEnd = m.value / scale > 0.9
              const anchor =
                i === 0 || nearEnd ? "right-0" : i === 1 ? "left-0" : "left-1/2 -translate-x-1/2"
              return (
                <div
                  key={m.label}
                  className={`absolute w-px bg-foreground/60 ${below ? "top-0 -bottom-5" : "-top-5 bottom-0"}`}
                  style={{ left: pct(m.value) }}
                  title={`${m.label} : ${formatCurrency(m.value)}`}
                >
                  <span
                    className={`absolute ${anchor} ${below ? "top-full" : "bottom-full"} px-1 text-[10px] leading-tight whitespace-nowrap tabular-nums text-muted-foreground`}
                  >
                    {m.short} {formatCurrency(m.value)}
                  </span>
                </div>
              )
            })}
          </div>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          {markers.map((m) => {
            const crossed = total > m.value
            const projected = !crossed && projection > m.value
            return (
              <Badge
                key={m.label}
                variant="outline"
                className={
                  crossed
                    ? "text-red-600 dark:text-red-400 border-red-300 dark:border-red-500/40"
                    : projected
                      ? "text-orange-600 dark:text-orange-400 border-orange-300 dark:border-orange-500/40"
                      : "text-green-600 dark:text-green-400 border-green-300 dark:border-green-500/40"
                }
              >
                {m.label} {formatCurrency(m.value)} ·{" "}
                {crossed ? "dépassé" : projected ? "risque de dépassement" : "OK"}
              </Badge>
            )
          })}
        </div>

        {notes.length > 0 && (
          <ul className="space-y-1.5">
            {notes.map((n, i) => {
              const Icon = LEVEL_STYLES[n.level].icon
              return (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <Icon className={`size-4 mt-0.5 shrink-0 ${LEVEL_STYLES[n.level].text}`} />
                  <span>
                    {n.text}
                    {n.vat && (
                      <>
                        {" "}
                        <Link href="/dashboard/settings?tab=fiscal" className="underline underline-offset-2 hover:text-foreground">
                          Régler la TVA
                        </Link>
                      </>
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
        )}

        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Info className="size-3.5 mt-0.5 shrink-0" />
          <span>
            CA encaissé = factures marquées payées dans l'année (avoirs déduits). Projection linéaire au
            rythme moyen depuis le 1er janvier.
            {exact
              ? " Seuils officiels (economie.gouv.fr)."
              : " Seuils de cette année non connus de l'application : seuils de la période la plus proche affichés."}
          </span>
        </p>
      </CardContent>
    </Card>
  )
}
