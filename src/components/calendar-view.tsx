import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Check, ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { createReminder, deleteReminder } from "@/app/actions/calendar"
import { UrssafDeclarationDialog } from "@/components/urssaf-declaration-dialog"
import type { TrackedPeriod } from "@/lib/urssaf-declarations"
import type { SerializedCalendarEvent } from "@/app/actions/calendar"

const MONTHS_FR = ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"]
const DAYS_FR = ["Lu","Ma","Me","Je","Ve","Sa","Di"]

const EVENT_CONFIG: Record<SerializedCalendarEvent["type"], { chip: string; text: string; dot: string; label: string }> = {
  payment:  { chip: "bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300",    text: "text-green-700 dark:text-green-400",   dot: "bg-green-500",  label: "Paiement" },
  deposit:  { chip: "bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-300",        text: "text-blue-700 dark:text-blue-400",     dot: "bg-blue-500",   label: "Acompte" },
  deadline: { chip: "bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300", text: "text-orange-700 dark:text-orange-400", dot: "bg-orange-500", label: "Échéance" },
  reminder: { chip: "bg-purple-100 text-purple-800 dark:bg-purple-500/15 dark:text-purple-300", text: "text-purple-700 dark:text-purple-400", dot: "bg-purple-500", label: "Rappel" },
  task:     { chip: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",            text: "text-sky-700 dark:text-sky-400",       dot: "bg-sky-500",    label: "Tâche" },
  urssaf:   { chip: "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300",          text: "text-rose-700 dark:text-rose-400",     dot: "bg-rose-500",   label: "Déclaration URSSAF" },
}

/** Déclaration URSSAF faite : même événement, en vert et coché. */
const DECLARED_CONFIG = { chip: "bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300", text: "text-green-700 dark:text-green-400", dot: "bg-green-500", label: "URSSAF déclarée" }

function configOf(ev: SerializedCalendarEvent) {
  return ev.urssaf?.declaration ? DECLARED_CONFIG : EVENT_CONFIG[ev.type]
}

function buildMonthGrid(year: number, month: number): (number | null)[] {
  const firstDay = new Date(year, month, 1)
  const lastDay = new Date(year, month + 1, 0)
  let startDow = firstDay.getDay() - 1
  if (startDow < 0) startDow = 6
  const days: (number | null)[] = []
  for (let i = 0; i < startDow; i++) days.push(null)
  for (let d = 1; d <= lastDay.getDate(); d++) days.push(d)
  while (days.length % 7 !== 0) days.push(null)
  return days
}

function toDateKey(year: number, month: number, day: number) {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

function groupByDay(events: SerializedCalendarEvent[]) {
  const map: Record<string, SerializedCalendarEvent[]> = {}
  for (const e of events) {
    const key = e.date.slice(0, 10)
    ;(map[key] ??= []).push(e)
  }
  return map
}

function formatDayFull(year: number, month: number, day: number) {
  return new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })
    .format(new Date(year, month, day))
}

export function CalendarView({ initialEvents }: { initialEvents: SerializedCalendarEvent[] }) {
  const router = useRouter()
  const today = new Date()

  const [year, setYear]           = useState(today.getFullYear())
  const [month, setMonth]         = useState(today.getMonth())
  const [selectedDay, setSelectedDay] = useState<number | null>(today.getDate())
  const [dialogOpen, setDialogOpen]   = useState(false)
  const [newTitle, setNewTitle]   = useState("")
  const [newDate, setNewDate]     = useState("")
  const [newDesc, setNewDesc]     = useState("")
  const [saving, setSaving]       = useState(false)
  const [deleting, setDeleting]   = useState<string | null>(null)

  const [declaring, setDeclaring] = useState<TrackedPeriod | null>(null)

  const days     = buildMonthGrid(year, month)
  const eventMap = groupByDay(initialEvents)

  function prevMonth() {
    if (month === 0) { setMonth(11); setYear(y => y - 1) } else setMonth(m => m - 1)
    setSelectedDay(null)
  }

  function nextMonth() {
    if (month === 11) { setMonth(0); setYear(y => y + 1) } else setMonth(m => m + 1)
    setSelectedDay(null)
  }

  function goToday() {
    setYear(today.getFullYear())
    setMonth(today.getMonth())
    setSelectedDay(today.getDate())
  }

  function openCreate(day?: number) {
    setNewDate(toDateKey(year, month, day ?? selectedDay ?? today.getDate()))
    setNewTitle("")
    setNewDesc("")
    setDialogOpen(true)
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!newTitle.trim()) return
    setSaving(true)
    await createReminder({ title: newTitle.trim(), description: newDesc.trim() || undefined, date: newDate })
    setSaving(false)
    setDialogOpen(false)
    router.refresh()
  }

  async function handleDelete(reminderId: string) {
    setDeleting(reminderId)
    await deleteReminder(reminderId)
    setDeleting(null)
    router.refresh()
  }

  const isToday = (d: number) => d === today.getDate() && month === today.getMonth() && year === today.getFullYear()

  const selectedKey    = selectedDay !== null ? toDateKey(year, month, selectedDay) : null
  const selectedEvents = selectedKey ? (eventMap[selectedKey] ?? []) : []

  return (
    <div className="flex gap-5 h-full min-h-0">
      {/* Calendar grid */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-semibold text-foreground w-44">
              {MONTHS_FR[month]} {year}
            </h1>
            <Button variant="ghost" size="icon" className="size-7" onClick={prevMonth}>
              <ChevronLeft className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon" className="size-7" onClick={nextMonth}>
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={goToday}>Aujourd’hui</Button>
            <Button size="sm" onClick={() => openCreate()}>
              <Plus className="size-3.5 mr-1" />
              Rappel
            </Button>
          </div>
        </div>

        {/* Day names */}
        <div className="grid grid-cols-7 border-t border-l border-border">
          {DAYS_FR.map(d => (
            <div key={d} className="border-r border-b border-border py-2 text-center text-xs font-medium text-muted-foreground">
              {d}
            </div>
          ))}
        </div>

        {/* Days */}
        <div className="grid grid-cols-7 border-l border-border flex-1">
          {days.map((day, i) => {
            if (!day) return (
              <div key={i} className="border-r border-b border-border bg-muted/60" />
            )

            const key       = toDateKey(year, month, day)
            const dayEvents = eventMap[key] ?? []
            const isSelected = selectedDay === day
            const isTdy      = isToday(day)

            return (
              <div
                key={i}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={`${new Intl.DateTimeFormat("fr-FR", { dateStyle: "full" }).format(new Date(year, month, day))}${dayEvents.length ? `, ${dayEvents.length} événement${dayEvents.length > 1 ? "s" : ""}` : ""}`}
                onClick={() => setSelectedDay(day)}
                onKeyDown={e => {
                  if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault()
                    setSelectedDay(day)
                  }
                }}
                className={`border-r border-b border-border p-1.5 cursor-pointer hover:bg-muted/50 transition-colors flex flex-col gap-0.5 min-h-[88px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                  isSelected ? "bg-accent" : ""
                }`}
              >
                <div className="flex items-center justify-between mb-0.5">
                  <span className={`text-xs font-medium w-5 h-5 flex items-center justify-center ${
                    isTdy ? "bg-primary text-primary-foreground rounded-full" : "text-foreground"
                  }`}>
                    {day}
                  </span>
                  {dayEvents.length > 0 && (
                    <button
                      type="button"
                      aria-label="Ajouter un événement ce jour"
                      onClick={e => { e.stopPropagation(); openCreate(day) }}
                      className="opacity-0 hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-foreground leading-none"
                    >
                      <Plus className="size-3" />
                    </button>
                  )}
                </div>
                {dayEvents.slice(0, 3).map(ev => {
                  const chipClass = `text-[10px] px-1 py-px truncate leading-4 ${configOf(ev).chip}`
                  return ev.href ? (
                    <Link
                      key={ev.id}
                      href={ev.href}
                      onClick={e => e.stopPropagation()}
                      title={ev.subtitle ? `${ev.title} — ${ev.subtitle}` : ev.title}
                      className={`${chipClass} hover:brightness-95 dark:hover:brightness-125 hover:underline`}
                    >
                      {ev.urssaf?.declaration && <Check className="mr-0.5 inline size-2.5" aria-label="Déclarée" />}
                      {ev.title}
                    </Link>
                  ) : (
                    <div key={ev.id} className={chipClass}>
                      {ev.title}
                    </div>
                  )
                })}
                {dayEvents.length > 3 && (
                  <div className="text-[10px] text-muted-foreground px-1">+{dayEvents.length - 3} autres</div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Day detail panel */}
      <div className="w-64 shrink-0 border border-border bg-card flex flex-col">
        {selectedDay ? (
          <>
            <div className="border-b border-border px-3 py-2.5">
              <p className="text-xs font-medium text-foreground capitalize leading-snug">
                {formatDayFull(year, month, selectedDay)}
              </p>
            </div>

            <div className="flex-1 overflow-y-auto">
              {selectedEvents.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full gap-1 px-4 text-center">
                  <p className="text-xs text-muted-foreground">Aucun événement</p>
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {selectedEvents.map(ev => {
                    const cfg = configOf(ev)
                    return (
                      <div key={ev.id} className="px-3 py-2.5 flex items-start gap-2">
                        <div className={`w-0.5 self-stretch mt-0.5 shrink-0 ${cfg.dot}`} />
                        {(() => {
                          const content = (
                            <>
                              <p className={`text-[9px] font-semibold uppercase tracking-wider mb-0.5 ${cfg.text}`}>
                                {cfg.label}
                              </p>
                              <p className="text-xs font-medium text-foreground leading-snug">{ev.title}</p>
                              {ev.subtitle && (
                                <p className="text-[10px] text-muted-foreground mt-0.5">{ev.subtitle}</p>
                              )}
                            </>
                          )
                          return ev.href ? (
                            <div className="flex-1 min-w-0">
                            <Link href={ev.href} className="group flex items-start gap-1">
                              <div className="flex-1 min-w-0 group-hover:underline">{content}</div>
                              <ChevronRight className="size-3 shrink-0 mt-1 text-muted-foreground group-hover:text-foreground" />
                            </Link>
                            {ev.urssaf?.isPeriodPast && (
                              <Button variant="outline" size="sm" className="mt-2 h-7 text-xs" onClick={() => setDeclaring(ev.urssaf!)}>
                                {ev.urssaf.declaration ? "Modifier" : "Marquer déclarée"}
                              </Button>
                            )}
                            </div>
                          ) : (
                            <div className="flex-1 min-w-0">{content}</div>
                          )
                        })()}
                        {ev.reminderId && (
                          <button
                            onClick={() => handleDelete(ev.reminderId!)}
                            disabled={deleting === ev.reminderId}
                            className="text-muted-foreground hover:text-destructive shrink-0 mt-0.5 disabled:opacity-40"
                          >
                            <Trash2 className="size-3" />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="border-t border-border p-2.5">
              <Button variant="outline" size="sm" className="w-full text-xs" onClick={() => openCreate(selectedDay)}>
                <Plus className="size-3 mr-1" />
                Ajouter un rappel
              </Button>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-center h-full">
            <p className="text-xs text-muted-foreground">Sélectionnez un jour</p>
          </div>
        )}
      </div>

      <UrssafDeclarationDialog target={declaring} onOpenChange={(open) => !open && setDeclaring(null)} />

      {/* Create reminder dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nouveau rappel</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4 mt-2">
            <Field>
              <FieldLabel>Titre *</FieldLabel>
              <Input
                value={newTitle}
                onChange={e => setNewTitle(e.target.value)}
                placeholder="Ex : Relancer le client Dupont"
                required
                autoFocus
              />
            </Field>
            <Field>
              <FieldLabel>Date *</FieldLabel>
              <input
                type="date"
                value={newDate}
                onChange={e => setNewDate(e.target.value)}
                required
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
              />
            </Field>
            <Field>
              <FieldLabel>Description (optionnel)</FieldLabel>
              <Input
                value={newDesc}
                onChange={e => setNewDesc(e.target.value)}
                placeholder="Détails supplémentaires..."
              />
            </Field>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Annuler</Button>
              <Button type="submit" disabled={saving || !newTitle.trim()}>
                {saving ? "Enregistrement..." : "Créer"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
