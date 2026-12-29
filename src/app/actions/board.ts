// Tableau d'idées (src-tauri/src/board.rs).
import { call, mutate } from "@/lib/data"
import type { Board, BoardCard, BoardProject, ChecklistItem, Priority, ProjectColor, ProjectKind } from "@/lib/board"

export type CardInput = {
  title: string
  description: string
  projectId: string | null
  priority: Priority
  /** AAAA-MM-JJ, ou vide. */
  dueDate: string
  checklist: ChecklistItem[]
}

export type ProjectInput = { name: string; color: ProjectColor; kind: ProjectKind; contactId: string | null }

/** Projet d'un contact, avec ses cartes non archivées. */
export type ContactProject = BoardProject & { cards: (BoardCard & { columnName: string; isDone: boolean })[] }

export async function getBoard(): Promise<Board> {
  return call<Board>("get_board")
}

export async function getContactProjects(contactId: string): Promise<ContactProject[]> {
  return call<ContactProject[]>("get_contact_projects", { contactId })
}

/** Nouvelle carte en haut de la colonne ; renvoie son identifiant. */
export async function createCard(columnId: string, title: string, projectId: string | null) {
  return mutate<string>("create_board_card", { columnId, data: { title, projectId } })
}

export async function updateCard(id: string, data: CardInput) {
  await mutate("update_board_card", { id, data })
}

/** Range la carte devant `beforeId` (null : à la fin de la colonne). */
export async function moveCardTo(id: string, columnId: string, beforeId: string | null) {
  await mutate("move_board_card", { id, columnId, beforeId })
}

export async function setCardArchived(id: string, archived: boolean) {
  await mutate("set_board_card_archived", { id, archived })
}

export async function deleteCard(id: string) {
  await mutate("delete_board_card", { id })
}

export async function saveColumn(id: string | null, data: { name: string; isDone: boolean }) {
  await mutate("save_board_column", { id, data })
}

export async function reorderColumns(ids: string[]) {
  await mutate("reorder_board_columns", { ids })
}

export async function deleteColumn(id: string, moveTo: string | null) {
  await mutate("delete_board_column", { id, moveTo })
}

export async function saveProject(id: string | null, data: ProjectInput) {
  await mutate("save_board_project", { id, data })
}

export async function setProjectArchived(id: string, archived: boolean) {
  await mutate("set_board_project_archived", { id, archived })
}

export async function deleteProject(id: string) {
  await mutate("delete_board_project", { id })
}
