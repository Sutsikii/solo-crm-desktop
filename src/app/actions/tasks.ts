// Tâches par contact (src-tauri/src/tasks.rs).
import { call, mutate } from "@/lib/data"
import type { TaskDueState } from "@/lib/tasks"

export type Task = {
  id: string
  title: string
  description: string | null
  status: "TODO" | "IN_PROGRESS" | "DONE"
  done: boolean
  /** Échéance (ISO, minuit UTC du jour choisi) ou null. */
  dueDate: string | null
  /** Calculé côté Rust avec la date locale du jour. */
  dueState: TaskDueState
  completedAt: string | null
  contactId: string
  createdAt: string
  /** Tableau de bord seulement. */
  contactName?: string
}

export type TaskInput = { title: string; description?: string; dueDate?: string }

export async function getContactTasks(contactId: string): Promise<Task[]> {
  return call<Task[]>("get_contact_tasks", { contactId })
}

export async function getOpenTasks(): Promise<Task[]> {
  return call<Task[]>("get_open_tasks")
}

export async function createTask(contactId: string, data: TaskInput) {
  return mutate<string>("create_task", { contactId, data })
}

export async function updateTask(id: string, data: TaskInput) {
  await mutate("update_task", { id, data })
}

export async function setTaskDone(id: string, done: boolean) {
  await mutate("set_task_done", { id, done })
}

export async function deleteTask(id: string) {
  await mutate("delete_task", { id })
}
