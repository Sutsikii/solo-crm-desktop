import { describe, expect, it } from "vitest"
import { firstSteps } from "./first-steps"

const empty = { companyName: null, siret: null, fiscalSaved: false, mailReady: false }

describe("firstSteps", () => {
  it("propose tout sur une installation neuve", () => {
    expect(firstSteps(empty).map((s) => s.done)).toEqual([false, false, false])
  })

  it("coche ce qui est fait ; un nom sans SIRET ne suffit pas", () => {
    expect(firstSteps({ ...empty, companyName: "Atelier Dupont" })[0].done).toBe(false)
    expect(firstSteps({ ...empty, companyName: "Atelier Dupont", siret: "12345678200002" }).map((s) => s.done)).toEqual([true, false, false])
  })

  it("disparaît une fois l'entreprise et la fiscalité réglées, même sans messagerie", () => {
    expect(firstSteps({ companyName: "Atelier Dupont", siret: "12345678200002", fiscalSaved: true, mailReady: false })).toEqual([])
  })
})
