// Prépare les brouillons des factures récurrentes arrivées à échéance : au
// lancement, au retour sur la fenêtre et toutes les 30 minutes. Les échéances
// passées pendant que l'application était fermée sont rattrapées. Les textes
// sont réécrits ici, le brouillon est créé côté Rust, une seule fois par échéance.
import { createRecurringDraft, getDueRecurringInvoices } from "@/app/actions/recurring"
import { notifyError } from "@/components/error-notice"
import { invalidate } from "@/lib/data"
import { logError } from "@/lib/log"
import { textFor } from "@/lib/recurring"

const PERIOD_MS = 30 * 60 * 1000

/** Échecs déjà signalés dans cette session. */
const reported = new Set<string>()

async function prepareAll(): Promise<number> {
  let created = 0
  // Échéances déjà tentées dans ce passage : un échec n'est pas réessayé en boucle.
  const tried = new Set<string>()
  try {
    for (;;) {
      const due = await getDueRecurringInvoices()
      const key = (r: (typeof due)[number]) => `${r.id}:${r.nextDate}:${r.updatedAt}`
      const todo = due.filter((r) => !tried.has(key(r)))
      if (todo.length === 0) break
      for (const r of todo) {
        tried.add(key(r))
        try {
          const ok = await createRecurringDraft(r.id, {
            date: r.nextDate,
            updatedAt: r.updatedAt,
            title: textFor(r.title, r.textDate, r.nextDate),
            labels: r.lines.map((l) => textFor(l.label, r.textDate, r.nextDate)),
          })
          if (ok) created++
        } catch (e) {
          logError("recurring", e)
          if (!reported.has(key(r))) {
            reported.add(key(r))
            notifyError(`La facture récurrente « ${r.title} » n'a pas pu être préparée : ${e instanceof Error ? e.message : String(e)}`)
          }
        }
      }
    }
  } catch (e) {
    logError("recurring", e)
  }
  if (created > 0) invalidate()
  return created
}

let queue: Promise<number> = Promise.resolve(0)

/** Un seul passage à la fois ; renvoie le nombre de brouillons créés. */
export function prepareRecurringDrafts(): Promise<number> {
  queue = queue.then(prepareAll)
  return queue
}

/** À monter une fois (mise en page). */
export function startRecurringRunner() {
  if (!("__TAURI_INTERNALS__" in window)) return () => {}
  const run = () => void prepareRecurringDrafts()
  run()
  const timer = setInterval(run, PERIOD_MS)
  window.addEventListener("focus", run)
  return () => {
    clearInterval(timer)
    window.removeEventListener("focus", run)
  }
}
