// Tableau d'idées (page Idées, src-tauri/src/board.rs) : filtres, tris et
// placement des cartes. Aucune dépendance à l'interface.
import { dayKey } from "@/lib/quote-terms"

/** Couleurs de projet : nom stocké en base (COLORS dans board.rs) et pastille. */
export const PROJECT_COLORS = {
  blue: { label: "Bleu", dot: "bg-blue-600 dark:bg-blue-400" },
  teal: { label: "Turquoise", dot: "bg-teal-600 dark:bg-teal-400" },
  green: { label: "Vert", dot: "bg-green-600 dark:bg-green-400" },
  amber: { label: "Jaune", dot: "bg-amber-500 dark:bg-amber-300" },
  orange: { label: "Orange", dot: "bg-orange-600 dark:bg-orange-400" },
  red: { label: "Rouge", dot: "bg-red-600 dark:bg-red-400" },
  pink: { label: "Rose", dot: "bg-pink-500 dark:bg-pink-400" },
  violet: { label: "Violet", dot: "bg-violet-600 dark:bg-violet-400" },
} as const

export type ProjectColor = keyof typeof PROJECT_COLORS
export type ProjectKind = "PERSONAL" | "CLIENT"
export type Priority = "LOW" | "NORMAL" | "HIGH"

export const PRIORITIES: { value: Priority; label: string }[] = [
  { value: "HIGH", label: "Haute" },
  { value: "NORMAL", label: "Normale" },
  { value: "LOW", label: "Basse" },
]

export type BoardProject = {
  id: string
  name: string
  color: ProjectColor
  kind: ProjectKind
  /** null : projet perso, ou client dont la fiche a été supprimée. */
  contactId: string | null
  contactName: string | null
  archived: boolean
}

/** `isDone` : colonne de cartes terminées (une date passée n'y est plus en retard). */
export type BoardColumn = { id: string; name: string; isDone: boolean }

export type ChecklistItem = { text: string; done: boolean }

export type BoardCard = {
  id: string
  title: string
  description: string | null
  priority: Priority
  dueDate: string | null
  checklist: ChecklistItem[]
  columnId: string
  projectId: string | null
  archivedAt: string | null
  createdAt: string
}

/** `cards` : dans l'ordre choisi à la main au sein de chaque colonne, archivées comprises. */
export type Board = { columns: BoardColumn[]; projects: BoardProject[]; cards: BoardCard[] }

// ── Filtres et tri ──────────────────────────────────────────────────────────

export type BoardSort = "manual" | "priority" | "due" | "created"

export const SORTS: { value: BoardSort; label: string }[] = [
  { value: "manual", label: "Tri manuel" },
  { value: "priority", label: "Par priorité" },
  { value: "due", label: "Par date limite" },
  { value: "created", label: "Par date d'ajout" },
]

export const ALL_PROJECTS = "ALL"
export const NO_PROJECT = "NONE"

export type BoardView = {
  kind: "ALL" | ProjectKind
  /** ALL, NONE (sans projet) ou l'identifiant d'un projet. */
  project: string
  sort: BoardSort
}

export const DEFAULT_VIEW: BoardView = { kind: "ALL", project: ALL_PROJECTS, sort: "manual" }

/** Vue enregistrée (JSON du stockage local), ou celle par défaut si elle est illisible. */
export function parseView(raw: string | null): BoardView {
  try {
    const v = JSON.parse(raw ?? "") as Partial<BoardView> | null
    return {
      kind: v?.kind === "PERSONAL" || v?.kind === "CLIENT" ? v.kind : "ALL",
      project: typeof v?.project === "string" ? v.project : ALL_PROJECTS,
      sort: SORTS.find((s) => s.value === v?.sort)?.value ?? "manual",
    }
  } catch {
    return DEFAULT_VIEW
  }
}

/** Projets proposés dans le filtre pour un type donné. */
export function projectsOfKind(projects: BoardProject[], kind: BoardView["kind"]) {
  return projects.filter((p) => !p.archived && (kind === "ALL" || p.kind === kind))
}

/** Oublie un projet filtré qui a été supprimé, archivé ou changé de type. */
export function validView(view: BoardView, projects: BoardProject[]): BoardView {
  if (view.project === ALL_PROJECTS) return view
  const known =
    view.project === NO_PROJECT ? view.kind === "ALL" : projectsOfKind(projects, view.kind).some((p) => p.id === view.project)
  return known ? view : { ...view, project: ALL_PROJECTS }
}

/** Minuscules sans accents. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

/** Cartes visibles : ni archivées, ni d'un projet archivé, dans le filtre et la recherche. */
export function filterCards(board: Board, view: BoardView, query = ""): BoardCard[] {
  const projects = new Map(board.projects.map((p) => [p.id, p]))
  const words = fold(query).split(/\s+/).filter(Boolean)
  return board.cards.filter((card) => {
    const project = card.projectId ? projects.get(card.projectId) : undefined
    if (card.archivedAt || project?.archived) return false
    if (view.kind !== "ALL" && project?.kind !== view.kind) return false
    if (view.project === NO_PROJECT && project) return false
    if (view.project !== ALL_PROJECTS && view.project !== NO_PROJECT && project?.id !== view.project) return false
    if (words.length === 0) return true
    const text = fold(
      [card.title, card.description, ...card.checklist.map((i) => i.text), project?.name, project?.contactName]
        .filter(Boolean)
        .join("\n"),
    )
    return words.every((w) => text.includes(w))
  })
}

const PRIORITY_RANK: Record<Priority, number> = { HIGH: 0, NORMAL: 1, LOW: 2 }

/** Trie sans modifier la liste ; à égalité, l'ordre manuel est gardé. */
export function sortCards(cards: BoardCard[], sort: BoardSort): BoardCard[] {
  const by: Record<BoardSort, (a: BoardCard, b: BoardCard) => number> = {
    manual: () => 0,
    priority: (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority],
    // Sans date limite : à la fin.
    due: (a, b) => (a.dueDate ? dayKey(a.dueDate) : "9999").localeCompare(b.dueDate ? dayKey(b.dueDate) : "9999"),
    // Les plus récentes d'abord.
    created: (a, b) => b.createdAt.localeCompare(a.createdAt),
  }
  return [...cards].sort(by[sort])
}

export function checklistProgress(items: ChecklistItem[]) {
  return { done: items.filter((i) => i.done).length, total: items.length }
}

// ── Déplacements ────────────────────────────────────────────────────────────

/**
 * Carte devant laquelle ranger `id` dans la colonne (null : à la fin), quand elle
 * est déposée devant la carte visible `beforeVisible` (null : après la dernière
 * visible). Les cartes masquées par un filtre gardent leur place.
 */
export function dropTarget(
  cards: BoardCard[],
  visible: BoardCard[],
  id: string,
  columnId: string,
  beforeVisible: string | null,
): string | null {
  const inColumn = (list: BoardCard[]) => list.filter((c) => c.columnId === columnId && c.id !== id)
  if (beforeVisible) return beforeVisible
  const last = inColumn(visible).at(-1)
  if (!last) return null
  const all = inColumn(cards)
  return all[all.findIndex((c) => c.id === last.id) + 1]?.id ?? null
}

/** Même résultat que move_card (board.rs) : affichage immédiat, avant la réponse de la base. */
export function moveCard(cards: BoardCard[], id: string, columnId: string, before: string | null): BoardCard[] {
  const card = cards.find((c) => c.id === id)
  if (!card || before === id) return cards
  const rest = cards.filter((c) => c.id !== id)
  const at = before ? rest.findIndex((c) => c.id === before) : rest.length
  return [...rest.slice(0, at), { ...card, columnId }, ...rest.slice(at)]
}

/** « Monter » / « Descendre » : carte visible devant laquelle aller, ou undefined si elle est au bout. */
export function stepTarget(visibleInColumn: BoardCard[], id: string, step: -1 | 1): string | null | undefined {
  const i = visibleInColumn.findIndex((c) => c.id === id)
  if (i < 0 || !visibleInColumn[i + step]) return undefined
  return visibleInColumn[step === -1 ? i - 1 : i + 2]?.id ?? null
}

/** Échange une colonne avec sa voisine. */
export function shiftColumn(columns: BoardColumn[], id: string, step: -1 | 1): string[] {
  const ids = columns.map((c) => c.id)
  const i = ids.indexOf(id)
  const j = i + step
  if (i >= 0 && j >= 0 && j < ids.length) [ids[i], ids[j]] = [ids[j], ids[i]]
  return ids
}
