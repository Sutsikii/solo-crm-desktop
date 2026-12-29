import { beforeEach, describe, expect, it, vi } from "vitest"

const invoke = vi.hoisted(() => vi.fn())
vi.mock("@tauri-apps/api/core", () => ({ invoke }))
const notifyError = vi.hoisted(() => vi.fn())
vi.mock("@/components/error-notice", () => ({ notifyError }))
vi.mock("@/lib/log", () => ({ logError: vi.fn() }))

import { prepareRecurringDrafts } from "./recurring-runner"

const template = (id: string, nextDate: string) => ({
  id,
  nextDate,
  textDate: "2027-01-01T00:00:00.000Z",
  updatedAt: "v1",
  title: "Maintenance janvier 2027",
  lines: [{ label: "Forfait janvier" }, { label: "Support" }],
})

describe("préparation des factures récurrentes", () => {
  beforeEach(() => {
    invoke.mockReset()
    notifyError.mockReset()
  })

  it("rattrape chaque échéance avec les textes de sa période", async () => {
    const dates = ["2027-01-01", "2027-02-01", "2027-03-01"].map((d) => `${d}T00:00:00.000Z`)
    const plans: unknown[] = []
    invoke.mockImplementation(async (command: string, args: { plan: unknown }) => {
      if (command === "get_due_recurring_invoices") return dates.length ? [template("r1", dates[0])] : []
      plans.push(args.plan)
      dates.shift()
      return true
    })
    expect(await prepareRecurringDrafts()).toBe(3)
    expect(plans).toMatchObject([
      { title: "Maintenance janvier 2027", labels: ["Forfait janvier", "Support"] },
      { title: "Maintenance février 2027", labels: ["Forfait février", "Support"] },
      { date: "2027-03-01T00:00:00.000Z", updatedAt: "v1", title: "Maintenance mars 2027" },
    ])
  })

  it("un échec ne bloque ni les autres modèles ni l'application", async () => {
    let done = false
    invoke.mockImplementation(async (command: string, args: { id: string }) => {
      const bad = template("bad", "2027-01-01T00:00:00.000Z")
      if (command === "get_due_recurring_invoices") return done ? [bad] : [bad, template("ok", "2027-01-01T00:00:00.000Z")]
      if (args.id === "bad") throw "base verrouillée"
      done = true
      return true
    })
    expect(await prepareRecurringDrafts()).toBe(1)
    expect(notifyError).toHaveBeenCalledTimes(1)
    // Passage suivant : nouvel essai, sans répéter le message.
    expect(await prepareRecurringDrafts()).toBe(0)
    expect(notifyError).toHaveBeenCalledTimes(1)
  })
})
