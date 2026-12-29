import { describe, expect, it } from "vitest"
import { invoiceStatusConfig, invoiceSteps, nextInvoiceStatuses, quoteStatusConfig, quoteSteps } from "./status-config"

describe("statuts", () => {
  it("frise d'une facture", () => {
    expect(invoiceSteps("DRAFT").current).toBe(0)
    expect(invoiceSteps("SENT").current).toBe(1)
    expect(invoiceSteps("PAID")).toMatchObject({ current: 2, tone: "success" })
    expect(invoiceSteps("OVERDUE")).toMatchObject({ current: 2, tone: "danger" })
    expect(invoiceSteps("OVERDUE").steps[2].label).toBe("En retard")
    expect(invoiceSteps("CANCELLED").cancelled).toBe(true)
    expect(invoiceStatusConfig.OVERDUE.label).toBe("En retard")
  })

  it("statuts proposés pour une facture", () => {
    expect(nextInvoiceStatuses("DRAFT")).toHaveLength(5)
    expect(nextInvoiceStatuses("SENT")).toEqual(["SENT", "PAID", "OVERDUE", "CANCELLED"])
    expect(nextInvoiceStatuses("CANCELLED")).toEqual(["SENT", "OVERDUE", "CANCELLED"])
  })

  it("frise d'un devis", () => {
    expect(quoteSteps("REJECTED").steps[2].label).toBe("Refusé")
    expect(quoteSteps("ACCEPTED").tone).toBe("success")
    expect(quoteSteps("EXPIRED")).toMatchObject({ current: 2, cancelled: true })
    expect(quoteSteps("EXPIRED").steps[2].label).toBe("Expiré")
    expect(quoteStatusConfig.EXPIRED).toEqual({ label: "Expiré", variant: "warning" })
  })
})
