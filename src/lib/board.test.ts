import { describe, expect, it } from "vitest"
import {
  checklistProgress,
  DEFAULT_VIEW,
  dropTarget,
  filterCards,
  moveCard,
  parseView,
  shiftColumn,
  sortCards,
  stepTarget,
  validView,
  type Board,
  type BoardCard,
  type BoardProject,
} from "./board"

const card = (id: string, over: Partial<BoardCard> = {}): BoardCard => ({
  id,
  title: id,
  description: null,
  priority: "NORMAL",
  dueDate: null,
  checklist: [],
  columnId: "k1",
  projectId: null,
  archivedAt: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  ...over,
})
const project = (id: string, over: Partial<BoardProject> = {}): BoardProject => ({
  id,
  name: id,
  color: "blue",
  kind: "PERSONAL",
  contactId: null,
  contactName: null,
  archived: false,
  ...over,
})
const ids = (cards: BoardCard[]) => cards.map((c) => c.id)

const board: Board = {
  columns: [
    { id: "k1", name: "Idées", isDone: false },
    { id: "k2", name: "Fait", isDone: true },
  ],
  projects: [
    project("blog", { name: "Blog" }),
    project("site", { name: "Refonte", kind: "CLIENT", contactId: "c1", contactName: "Société Générale" }),
    project("vieux", { archived: true }),
  ],
  cards: [
    card("libre"),
    card("article", { projectId: "blog", title: "Écrire un article" }),
    card("maquette", { projectId: "site", checklist: [{ text: "Logo", done: true }] }),
    card("rangee", { projectId: "site", archivedAt: "2026-12-02" }),
    card("masquee", { projectId: "vieux" }),
  ],
}

describe("filtres", () => {
  it("type, projet et cartes sans projet", () => {
    expect(ids(filterCards(board, DEFAULT_VIEW))).toEqual(["libre", "article", "maquette"])
    expect(ids(filterCards(board, { ...DEFAULT_VIEW, kind: "PERSONAL" }))).toEqual(["article"])
    expect(ids(filterCards(board, { ...DEFAULT_VIEW, kind: "CLIENT" }))).toEqual(["maquette"])
    expect(ids(filterCards(board, { ...DEFAULT_VIEW, project: "blog" }))).toEqual(["article"])
    expect(ids(filterCards(board, { ...DEFAULT_VIEW, project: "NONE" }))).toEqual(["libre"])
  })

  it("recherche sans accents dans le titre, la liste, le projet et le client", () => {
    const find = (q: string) => ids(filterCards(board, DEFAULT_VIEW, q))
    expect(find("ecrire")).toEqual(["article"])
    expect(find("logo")).toEqual(["maquette"])
    expect(find("generale refonte")).toEqual(["maquette"])
    expect(find("refonte article")).toEqual([])
  })

  it("garde la vue enregistrée, sauf un projet qui n'est plus proposé", () => {
    const view = { kind: "CLIENT", project: "site", sort: "due" } as const
    expect(parseView(JSON.stringify(view))).toEqual(view)
    expect(parseView(null)).toEqual(DEFAULT_VIEW)
    expect(parseView("null")).toEqual(DEFAULT_VIEW)
    expect(parseView('{"kind":"X","sort":"Y"}')).toEqual(DEFAULT_VIEW)
    expect(validView(view, board.projects)).toEqual(view)
    expect(validView({ ...view, project: "blog" }, board.projects).project).toBe("ALL")
    expect(validView({ ...DEFAULT_VIEW, project: "vieux" }, board.projects).project).toBe("ALL")
    expect(validView({ ...DEFAULT_VIEW, project: "NONE" }, board.projects).project).toBe("NONE")
    expect(validView({ ...view, project: "NONE" }, board.projects).project).toBe("ALL")
  })
})

describe("tri", () => {
  const cards = [
    card("a", { priority: "LOW", dueDate: "2027-02-01T00:00:00.000Z", createdAt: "2026-12-03" }),
    card("b", { priority: "HIGH", createdAt: "2026-12-01" }),
    card("c", { dueDate: "2027-01-01T00:00:00.000Z", createdAt: "2026-12-02" }),
    card("d", { priority: "HIGH", createdAt: "2026-12-04" }),
  ]
  it("manuel, priorité, date limite, date d'ajout", () => {
    expect(ids(sortCards(cards, "manual"))).toEqual(["a", "b", "c", "d"])
    expect(ids(sortCards(cards, "priority"))).toEqual(["b", "d", "c", "a"])
    expect(ids(sortCards(cards, "due"))).toEqual(["c", "a", "b", "d"])
    expect(ids(sortCards(cards, "created"))).toEqual(["d", "a", "c", "b"])
    expect(ids(cards)).toEqual(["a", "b", "c", "d"])
  })
})

describe("déplacements", () => {
  const cards = [card("a"), card("b"), card("c"), card("x", { columnId: "k2" })]
  const column = (list: BoardCard[], id: string) => ids(list.filter((c) => c.columnId === id))

  it("dans une colonne et vers une autre", () => {
    expect(column(moveCard(cards, "c", "k1", "a"), "k1")).toEqual(["c", "a", "b"])
    expect(column(moveCard(cards, "a", "k1", null), "k1")).toEqual(["b", "c", "a"])
    const moved = moveCard(cards, "a", "k2", "x")
    expect(column(moved, "k1")).toEqual(["b", "c"])
    expect(column(moved, "k2")).toEqual(["a", "x"])
    expect(moveCard(cards, "a", "k1", "a")).toBe(cards)
  })

  it("respecte les cartes masquées par un filtre", () => {
    // « b » masquée : déposer « c » après « a » la range avant « b ».
    const visible = [cards[0], cards[2]]
    expect(dropTarget(cards, visible, "c", "k1", null)).toBe("b")
    expect(dropTarget(cards, visible, "c", "k1", "a")).toBe("a")
    // Aucune carte visible, ou dernière de la colonne : à la fin.
    expect(dropTarget(cards, [], "x", "k1", null)).toBeNull()
    expect(dropTarget(cards, cards, "x", "k1", null)).toBeNull()
  })

  it("monter et descendre d'un cran", () => {
    const list = cards.slice(0, 3)
    expect(stepTarget(list, "b", -1)).toBe("a")
    expect(stepTarget(list, "a", 1)).toBe("c")
    expect(stepTarget(list, "b", 1)).toBeNull()
    expect(stepTarget(list, "a", -1)).toBeUndefined()
    expect(stepTarget(list, "c", 1)).toBeUndefined()
  })

  it("colonnes", () => {
    expect(shiftColumn(board.columns, "k1", 1)).toEqual(["k2", "k1"])
    expect(shiftColumn(board.columns, "k1", -1)).toEqual(["k1", "k2"])
  })
})

it("avancement de la liste à cocher", () => {
  expect(checklistProgress([{ text: "a", done: true }, { text: "b", done: false }])).toEqual({ done: 1, total: 2 })
})
