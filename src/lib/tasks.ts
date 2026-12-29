// Libellés des échéances de tâches (fiche contact, tableau de bord, Ctrl+K).
import { dayKey, daysLeft } from "@/lib/quote-terms"

export type TaskDueState = "overdue" | "today" | "upcoming" | "none" | "done"

/** Même règle que tasks.rs::due_state, pour un affichage hors backend. */
export function taskDueState(done: boolean, dueDate: string | null, today: Date = new Date()): TaskDueState {
  if (done) return "done"
  if (!dueDate) return "none"
  const n = daysLeft(dueDate, today)
  if (n < 0) return "overdue"
  if (n === 0) return "today"
  return "upcoming"
}

const shortDate = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" })

/** « En retard de 2 jours », « Aujourd'hui », « Demain », « Le 20 déc. ». */
export function taskDueLabel(dueDate: string | null, today: Date = new Date()): string | null {
  if (!dueDate) return null
  const n = daysLeft(dueDate, today)
  if (n < -1) return `En retard de ${-n} jours`
  if (n === -1) return "En retard d'un jour"
  if (n === 0) return "Aujourd'hui"
  if (n === 1) return "Demain"
  if (n < 7) {
    const weekday = new Intl.DateTimeFormat("fr-FR", { weekday: "long", timeZone: "UTC" }).format(
      new Date(`${dayKey(dueDate)}T00:00:00Z`),
    )
    return weekday.charAt(0).toUpperCase() + weekday.slice(1)
  }
  return `Le ${shortDate.format(new Date(`${dayKey(dueDate)}T00:00:00Z`))}`
}

/** Classes de couleur de l'échéance (thèmes clair et sombre). */
export function taskDueClass(state: TaskDueState): string {
  if (state === "overdue") return "text-destructive"
  if (state === "today") return "text-amber-700 dark:text-amber-400"
  return "text-muted-foreground"
}

/** Résumé pour l'en-tête : « 2 en retard · 1 aujourd'hui · 5 à faire ». */
export function summarizeTasks(tasks: { dueState: TaskDueState }[]) {
  const open = tasks.filter((t) => t.dueState !== "done")
  return {
    open: open.length,
    overdue: open.filter((t) => t.dueState === "overdue").length,
    today: open.filter((t) => t.dueState === "today").length,
  }
}

/** Valeur d'un <input type="date"> pour une échéance stockée en ISO. */
export function dueInputValue(dueDate: string | null): string {
  return dueDate ? dayKey(dueDate) : ""
}
