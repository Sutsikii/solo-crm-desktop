import { describe, expect, it } from "vitest"
import { dueInputValue, summarizeTasks, taskDueLabel, taskDueState } from "./tasks"

const today = new Date(2026, 11, 16, 15, 30) // mercredi 16 décembre 2026

describe("échéances des tâches", () => {
  it("état par rapport au jour local", () => {
    expect(taskDueState(false, "2026-12-15T00:00:00.000Z", today)).toBe("overdue")
    expect(taskDueState(false, "2026-12-16T00:00:00.000Z", today)).toBe("today")
    expect(taskDueState(false, "2026-12-17", today)).toBe("upcoming")
    expect(taskDueState(false, null, today)).toBe("none")
    expect(taskDueState(true, "2020-01-01", today)).toBe("done")
  })

  it("libellés", () => {
    expect(taskDueLabel(null, today)).toBeNull()
    expect(taskDueLabel("2026-12-13T00:00:00.000Z", today)).toBe("En retard de 3 jours")
    expect(taskDueLabel("2026-12-15", today)).toBe("En retard d'un jour")
    expect(taskDueLabel("2026-12-16", today)).toBe("Aujourd'hui")
    expect(taskDueLabel("2026-12-17", today)).toBe("Demain")
    expect(taskDueLabel("2026-12-19", today)).toBe("Samedi")
    expect(taskDueLabel("2027-01-04T00:00:00.000Z", today)).toBe("Le 4 janv.")
  })

  it("résumé et valeur du champ date", () => {
    expect(
      summarizeTasks([{ dueState: "overdue" }, { dueState: "today" }, { dueState: "none" }, { dueState: "done" }]),
    ).toEqual({ open: 3, overdue: 1, today: 1 })
    expect(dueInputValue("2026-12-20T00:00:00.000Z")).toBe("2026-12-20")
    expect(dueInputValue(null)).toBe("")
  })
})
