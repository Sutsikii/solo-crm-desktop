// Calendrier (src-tauri/src/misc.rs).
import { call, mutate } from "@/lib/data"
import type { TrackedPeriod } from "@/lib/urssaf-declarations"

export type CalendarEventType = "payment" | "deposit" | "deadline" | "reminder" | "task" | "urssaf"

export type SerializedCalendarEvent = {
  id: string
  type: CalendarEventType
  title: string
  subtitle?: string
  date: string
  href?: string
  reminderId?: string
  /** Période de déclaration (événements « urssaf ») : permet de la marquer comme faite. */
  urssaf?: TrackedPeriod
}

export async function getCalendarEvents(): Promise<SerializedCalendarEvent[]> {
  return call<SerializedCalendarEvent[]>("get_calendar_events")
}

export async function createReminder(data: { title: string; description?: string; date: string }) {
  await mutate("create_reminder", { data })
}

export async function deleteReminder(id: string) {
  await mutate("delete_reminder", { id })
}
