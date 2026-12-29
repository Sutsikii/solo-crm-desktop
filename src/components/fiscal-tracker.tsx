import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Banknote,
  ChevronLeft,
  ChevronRight,
  History,
  RotateCcw,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react"
import type { YearTotal } from "@/app/actions/fiscal"
import { quarterOf } from "@/lib/fiscal-utils"
import { trackPeriods, type TrackedPeriod, type UrssafDeclaration } from "@/lib/urssaf-declarations"
import { UrssafDeclarationDialog } from "@/components/urssaf-declaration-dialog"
import { REGIME_START_YEAR, formatRate, totalRate, urssafRatesAt, yearRateLabel } from "@/lib/urssaf-rates"
import { MicroThresholdGauge } from "@/components/micro-threshold-gauge"

type Frequency = "MONTHLY" | "QUARTERLY"

type FiscalSettingsData = {
  declarationFrequency: Frequency
  activityType: string
  versementLiberatoire: boolean
  artisan: boolean
}

const QUARTERS = [
  { short: "T1", months: "Jan – Mar" },
  { short: "T2", months: "Avr – Jun" },
  { short: "T3", months: "Jul – Sep" },
  { short: "T4", months: "Oct – Déc" },
] as const

type QuoteEntry = {
  id: string
  activityDate: string
  amount: string
  description: string
  invoiceNumber: string
  invoiceType: string
  contactId: string | null
  contactName: string | null
}

function formatCurrency(n: number) {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(n)
}

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "short" }).format(new Date(iso))
}

/** Évolution en % par rapport à `previous`, ou null si pas de base de comparaison. */
function evolution(current: number, previous: number | undefined): number | null {
  if (previous === undefined || previous <= 0) return null
  return ((current - previous) / previous) * 100
}

function EvolutionBadge({ value }: { value: number | null }) {
  if (value === null) return <span className="text-muted-foreground">—</span>
  const up = value >= 0
  const Icon = up ? TrendingUp : TrendingDown
  return (
    <span className={`inline-flex items-center gap-1 tabular-nums ${up ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"}`}>
      <Icon className="size-3.5" />
      {up ? "+" : ""}
      {value.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} %
    </span>
  )
}

function SummaryCard({
  label,
  value,
  icon: Icon,
  color,
  bg,
  hint,
}: {
  label: string
  value: string
  icon: React.ElementType
  color: string
  bg: string
  hint?: React.ReactNode
}) {
  return (
    <div className="rounded-xl border bg-card p-5 flex flex-col justify-between gap-4">
      <div className={`w-fit rounded-lg p-2 ${bg}`}>
        <Icon className={`size-5 ${color}`} />
      </div>
      <div>
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold tabular-nums mt-0.5">{value}</p>
        {hint && <p className="text-xs text-muted-foreground mt-1">{hint}</p>}
      </div>
    </div>
  )
}

function DeclarationStatusBadge({ period: p }: { period: TrackedPeriod }) {
  switch (p.status) {
    case "DECLARED":
      return (
        <div className="flex flex-col items-start gap-1">
          <Badge variant="outline" className="text-green-600 dark:text-green-400 border-green-300 dark:border-green-500/40">
            Déclarée le {p.declaration!.declaredAt.slice(0, 10).split("-").reverse().join("/")}
          </Badge>
          {p.revenueChanged && (
            <span className="text-xs text-amber-700 dark:text-amber-400">
              CA modifié depuis : {formatCurrency(p.declaration!.revenue)} déclarés
            </span>
          )}
        </div>
      )
    case "CURRENT":
      return <Badge variant="default">En cours</Badge>
    case "TO_DECLARE":
      return <Badge variant="outline" className="text-orange-600 dark:text-orange-400 border-orange-300 dark:border-orange-500/40">À déclarer</Badge>
    case "LATE":
      return <Badge variant="outline" className="text-red-600 dark:text-red-400 border-red-300 dark:border-red-500/40">En retard</Badge>
    case "PAST":
      return <Badge variant="secondary">Passé</Badge>
    default:
      return <Badge variant="outline">À venir</Badge>
  }
}

export function FiscalTracker({
  year,
  yearlyTotals,
  entries,
  previousYearTotal,
  settings: initialSettings,
  declarations,
}: {
  year: number
  /** CA par année (décroissant), année en cours incluse */
  yearlyTotals: YearTotal[]
  entries: QuoteEntry[]
  previousYearTotal: number
  settings: FiscalSettingsData
  /** Déclarations URSSAF marquées comme faites, toutes années */
  declarations: UrssafDeclaration[]
}) {
  const router = useRouter()
  const [, startTransition] = useTransition()
  // Trimestre affiché dans l'historique (null = toute l'année). Remis à zéro
  // au changement d'année : la page remonte le composant avec key={year}.
  const [quarter, setQuarter] = useState<number | null>(null)
  const [declaring, setDeclaring] = useState<TrackedPeriod | null>(null)
  const toggleQuarter = (q: number) => setQuarter((cur) => (cur === q ? null : q))

  const currentYear = new Date().getFullYear()
  const isPastYear = year < currentYear
  // L'année affichée figure toujours dans la liste, même sans encaissement
  // (ex. ?year=2021 saisi à la main), sinon le sélecteur resterait vide.
  const years = Array.from(new Set([...yearlyTotals.map((t) => t.year), year])).sort(
    (a, b) => b - a
  )
  const totalOf = (y: number) => yearlyTotals.find((t) => t.year === y)
  const idx = years.indexOf(year)
  const olderYear = years[idx + 1] as number | undefined
  const newerYear = idx > 0 ? years[idx - 1] : undefined
  const goToYear = (y: number) =>
    startTransition(() => router.push(`/dashboard/administratif/fiscal?year=${y}`))
  const history = yearlyTotals
  const maxHistoryTotal = Math.max(...history.map((t) => t.total), 0)

  const { declarationFrequency, activityType } = initialSettings
  // Chaque encaissement est soumis au taux en vigueur le jour où il est encaissé.
  const rateAt = (date: string) => urssafRatesAt(initialSettings, date)
  const rateLabel = yearRateLabel(activityType, year)

  const entriesWithCumul = entries.reduce<
    Array<QuoteEntry & { brut: number; rate: number; urssaf: number; net: number; cumulBrut: number; cumulNet: number }>
  >((acc, e) => {
    const brut = parseFloat(e.amount)
    const rates = rateAt(e.activityDate)
    const rate = totalRate(rates)
    const urssaf = (brut * rate) / 100
    const net = brut - urssaf
    const prev = acc[acc.length - 1]
    const cumulBrut = (prev?.cumulBrut ?? 0) + brut
    const cumulNet = (prev?.cumulNet ?? 0) + net
    return [...acc, { ...e, brut, rate, urssaf, net, cumulBrut, cumulNet }]
  }, [])

  const totalBrut = entriesWithCumul.reduce((s, e) => s + e.brut, 0)

  // Le cumul reste calculé depuis le 1er janvier, même quand on filtre un trimestre.
  const visibleEntries =
    quarter === null
      ? entriesWithCumul
      : entriesWithCumul.filter((e) => quarterOf(e.activityDate) === quarter)
  const visibleBrut = visibleEntries.reduce((s, e) => s + e.brut, 0)
  const visibleUrssaf = visibleEntries.reduce((s, e) => s + e.urssaf, 0)
  const visibleNet = visibleBrut - visibleUrssaf
  const periodLabel = quarter === null ? String(year) : `${QUARTERS[quarter].short} ${year}`
  const countInQuarter = (q: number) =>
    entries.filter((e) => quarterOf(e.activityDate) === q).length

  const periods = trackPeriods(initialSettings, year, entries, declarations)
  // Total payé à l'Urssaf : somme des déclarations, chacune arrondie à l'euro.
  const sumOf = (k: "cotisations" | "cfp" | "vl" | "urssaf") => periods.reduce((s, p) => s + p[k], 0)
  const totalUrssaf = sumOf("urssaf")
  const totalNet = totalBrut - totalUrssaf
  const withVl = initialSettings.versementLiberatoire
  const breakdown = [
    `cotisations ${formatCurrency(sumOf("cotisations"))} (${rateLabel})`,
    `CFP ${formatCurrency(sumOf("cfp"))}`,
    ...(withVl ? [`impôt (versement libératoire) ${formatCurrency(sumOf("vl"))}`] : []),
  ].join(" · ")

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[28px] font-light tracking-tight">Suivi fiscal – Auto-entrepreneur</h1>
          <p className="text-sm text-muted-foreground mt-0.5 flex items-center gap-2">
            Exercice {year}
            {isPastYear && <Badge variant="secondary">Exercice clos · consultation</Badge>}
            {year > currentYear && <Badge variant="outline">Année à venir</Badge>}
            {year < REGIME_START_YEAR && (
              <Badge variant="outline">Avant 2009 : pas de régime micro-social, montants indicatifs</Badge>
            )}
          </p>
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="Choisir l'année">
          {year !== currentYear && (
            <Button variant="ghost" size="sm" className="mr-1" onClick={() => goToYear(currentYear)}>
              <RotateCcw className="size-3.5" />
              Revenir à {currentYear}
            </Button>
          )}
          <Button
            variant="outline"
            size="icon"
            disabled={olderYear === undefined}
            title={olderYear !== undefined ? `Exercice ${olderYear}` : "Pas d'année plus ancienne"}
            aria-label="Année précédente"
            onClick={() => olderYear !== undefined && goToYear(olderYear)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Select value={String(year)} onValueChange={(v) => goToYear(Number(v))}>
            <SelectTrigger className="w-28">
              <SelectValue>{year}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {years.map((y) => {
                const t = totalOf(y)
                return (
                  <SelectItem key={y} value={String(y)}>
                    <span className="tabular-nums">{y}</span>
                    <span className="ml-2 text-xs text-muted-foreground tabular-nums">
                      {y === currentYear ? "en cours" : t?.count ? formatCurrency(t.total) : "aucun encaissement"}
                    </span>
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="icon"
            disabled={newerYear === undefined}
            title={newerYear !== undefined ? `Exercice ${newerYear}` : "Pas d'année plus récente"}
            aria-label="Année suivante"
            onClick={() => newerYear !== undefined && goToYear(newerYear)}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <SummaryCard
          label="Total CA annuel"
          value={formatCurrency(totalBrut)}
          icon={TrendingUp}
          color="text-green-600 dark:text-green-400"
          bg="bg-green-50 dark:bg-green-500/10"
          hint={
            previousYearTotal > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                {year - 1} : {formatCurrency(previousYearTotal)}
                <EvolutionBadge value={evolution(totalBrut, previousYearTotal)} />
                {year === currentYear && <span>(année en cours)</span>}
              </span>
            ) : undefined
          }
        />
        <SummaryCard
          label={withVl ? "Total URSSAF (cotisations, CFP, impôt)" : "Total URSSAF (cotisations et CFP)"}
          value={formatCurrency(totalUrssaf)}
          icon={Banknote}
          color="text-orange-600 dark:text-orange-400"
          bg="bg-orange-50 dark:bg-orange-500/10"
          hint={breakdown}
        />
        <SummaryCard
          label={withVl ? "Revenu net (après impôt)" : "Revenu net"}
          value={formatCurrency(totalNet)}
          icon={Wallet}
          color="text-blue-600 dark:text-blue-400"
          bg="bg-blue-50 dark:bg-blue-500/10"
        />
      </div>

      <MicroThresholdGauge
        year={year}
        entries={entries}
        previousYearTotal={previousYearTotal}
        activityType={initialSettings.activityType}
      />

      <Card>
        <CardHeader className="py-4">
          <CardTitle className="text-sm font-medium">
            Échéances de déclaration URSSAF – {year}
          </CardTitle>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Période</TableHead>
                <TableHead className="text-right">CA brut</TableHead>
                <TableHead className="text-right">À payer</TableHead>
                <TableHead>Date limite</TableHead>
                <TableHead>Statut</TableHead>
                <TableHead className="w-0"><span className="sr-only">Action</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {periods.map((p, i) => {
                // En déclaration trimestrielle, cliquer une ligne filtre l'historique.
                const clickable = declarationFrequency === "QUARTERLY"
                const selected = clickable && quarter === i
                return (
                <TableRow
                  key={p.label}
                  data-state={selected ? "selected" : undefined}
                  title={clickable ? (selected ? "Revoir toute l'année" : `Voir uniquement le ${QUARTERS[i].short}`) : undefined}
                  onClick={clickable ? () => toggleQuarter(i) : undefined}
                  className={[
                    p.brut === 0 ? "text-muted-foreground" : "",
                    clickable ? "cursor-pointer" : "",
                  ].join(" ")}
                >
                  <TableCell className="font-medium">{p.label}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCurrency(p.brut)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-orange-600 dark:text-orange-400">
                    <span
                      title={`Cotisations ${formatCurrency(p.cotisations)}${p.rates.length ? ` (${p.rates.map(formatRate).join(" / ")})` : ""} · CFP ${formatCurrency(p.cfp)}${withVl ? ` · versement libératoire ${formatCurrency(p.vl)}` : ""}`}
                    >
                      {formatCurrency(p.urssaf)}
                    </span>
                  </TableCell>
                  <TableCell className="text-sm">
                    {new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium" }).format(
                      p.deadline
                    )}
                  </TableCell>
                  <TableCell>
                    <DeclarationStatusBadge period={p} />
                  </TableCell>
                  <TableCell className="text-right">
                    {p.isPeriodPast && (
                      <Button
                        variant={p.status === "TO_DECLARE" || p.status === "LATE" ? "outline" : "ghost"}
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation() // la ligne filtre l'historique
                          setDeclaring(p)
                        }}
                      >
                        {p.declaration ? "Modifier" : "Marquer déclarée"}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="py-4 flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
          <CardTitle className="text-sm font-medium">
            {visibleEntries.length} encaissement{visibleEntries.length > 1 ? "s" : ""} – {periodLabel}
            {quarter !== null && (
              <span className="ml-2 font-normal text-muted-foreground">
                ({QUARTERS[quarter].months})
              </span>
            )}
          </CardTitle>
          <div className="flex items-center gap-1" role="group" aria-label="Filtrer par trimestre">
            <Button
              size="sm"
              variant={quarter === null ? "default" : "outline"}
              aria-pressed={quarter === null}
              onClick={() => setQuarter(null)}
            >
              Tout
            </Button>
            {QUARTERS.map((q, i) => (
              <Button
                key={q.short}
                size="sm"
                variant={quarter === i ? "default" : "outline"}
                aria-pressed={quarter === i}
                title={`${q.months} · ${countInQuarter(i)} encaissement${countInQuarter(i) > 1 ? "s" : ""}`}
                onClick={() => toggleQuarter(i)}
              >
                {q.short}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date encaissement</TableHead>
                  <TableHead>Numéro</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Client</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead className="text-right">Brut HT</TableHead>
                  <TableHead className="text-right">
                    URSSAF
                  </TableHead>
                  <TableHead className="text-right">Net</TableHead>
                  <TableHead className="text-right">Cumul brut</TableHead>
                  <TableHead className="text-right">Cumul net</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleEntries.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={10}
                      className="py-12 text-center text-sm text-muted-foreground"
                    >
                      Aucune facture encaissée pour {periodLabel}.
                    </TableCell>
                  </TableRow>
                )}
                {visibleEntries.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="text-sm">{formatDate(e.activityDate)}</TableCell>
                    <TableCell className="text-sm font-mono">{e.invoiceNumber || "—"}</TableCell>
                    <TableCell>
                      {e.invoiceType === "DEPOSIT" ? (
                        <Badge variant="secondary">Acompte</Badge>
                      ) : e.invoiceType === "CREDIT_NOTE" ? (
                        <Badge variant="outline" className="text-red-600 dark:text-red-400 border-red-300 dark:border-red-500/40">Avoir</Badge>
                      ) : e.invoiceType === "EXTERNAL" ? (
                        <Badge variant="outline" className="text-muted-foreground">Hors CRM</Badge>
                      ) : e.invoiceType === "BALANCE" ? (
                        <Badge variant="outline" className="text-green-600 dark:text-green-400 border-green-300 dark:border-green-500/40">Solde</Badge>
                      ) : (
                        <Badge variant="outline">Standard</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">{e.contactName ?? "—"}</TableCell>
                    <TableCell className="text-sm text-muted-foreground max-w-36 truncate">
                      {e.description}
                    </TableCell>
                    <TableCell className="text-right font-medium text-sm tabular-nums">
                      {formatCurrency(e.brut)}
                    </TableCell>
                    <TableCell
                      className="text-right text-sm text-orange-600 dark:text-orange-400 tabular-nums"
                      title={`Taux prélevé à cette date : ${formatRate(e.rate)}`}
                    >
                      {formatCurrency(e.urssaf)}
                    </TableCell>
                    <TableCell className="text-right text-sm font-medium tabular-nums">
                      {formatCurrency(e.net)}
                    </TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                      {formatCurrency(e.cumulBrut)}
                    </TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                      {formatCurrency(e.cumulNet)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {visibleEntries.length > 0 && (
            <div className="px-4 py-3 border-t flex items-center justify-end gap-6 text-sm">
              <span>
                Total brut :{" "}
                <span className="font-semibold">{formatCurrency(visibleBrut)}</span>
              </span>
              <span className="text-orange-600 dark:text-orange-400">
                URSSAF :{" "}
                <span className="font-semibold">{formatCurrency(visibleUrssaf)}</span>
              </span>
              <span>
                Net :{" "}
                <span className="font-semibold">{formatCurrency(visibleNet)}</span>
              </span>
            </div>
          )}
        </CardContent>
      </Card>

      {history.length > 1 && (
        <Card>
          <CardHeader className="py-4">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <History className="size-4 text-muted-foreground" />
              Historique des années
            </CardTitle>
          </CardHeader>
          <CardContent className="px-0 pb-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">Année</TableHead>
                  <TableHead className="text-right w-28">Factures</TableHead>
                  <TableHead className="text-right w-36">CA encaissé</TableHead>
                  <TableHead className="w-28">Évolution</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((t) => {
                  const selected = t.year === year
                  return (
                    <TableRow
                      key={t.year}
                      data-state={selected ? "selected" : undefined}
                      title={selected ? "Année affichée" : `Afficher l'exercice ${t.year}`}
                      onClick={selected ? undefined : () => goToYear(t.year)}
                      className={selected ? "" : "cursor-pointer"}
                    >
                      <TableCell className="font-medium tabular-nums">
                        {t.year}
                        {t.year === currentYear && (
                          <span className="ml-2 text-xs font-normal text-muted-foreground">en cours</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{t.count}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatCurrency(t.total)}
                      </TableCell>
                      <TableCell className="text-sm">
                        <EvolutionBadge value={evolution(t.total, totalOf(t.year - 1)?.total)} />
                      </TableCell>
                      <TableCell className="pr-6">
                        <div className="h-1.5 w-full rounded-full bg-muted">
                          <div
                            className={`h-full rounded-full ${selected ? "bg-primary" : "bg-primary/40"}`}
                            style={{
                              width: `${maxHistoryTotal > 0 ? Math.max(0, (t.total / maxHistoryTotal) * 100) : 0}%`,
                            }}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
            <p className="px-4 py-3 border-t text-xs text-muted-foreground">
              Cliquez sur une année pour revoir son suivi fiscal. L'évolution de l'année en cours compare un exercice
              incomplet à une année entière.
            </p>
          </CardContent>
        </Card>
      )}
      <UrssafDeclarationDialog target={declaring} onOpenChange={(open) => !open && setDeclaring(null)} />
    </div>
  )
}
