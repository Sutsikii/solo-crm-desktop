import { useState } from "react"
import { MarkPaidDialog } from "@/components/mark-paid-dialog"
import { paymentMethodLabel } from "@/lib/payment-methods"

function formatDate(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-")
  return `${d}/${m}/${y}`
}

/** « Payée le … · Virement » : ouvre la correction de la date et du mode de règlement. */
export function PaidAtPicker({
  invoice,
}: {
  invoice: { id: string; number: string; type?: string; paidAt: string; paymentMethod?: string | null }
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Modifier la date ou le mode de règlement"
        className="inline-flex flex-col items-start rounded-md px-1 -mx-1 text-left text-xs font-medium text-green-600 dark:text-green-400 underline-offset-2 hover:underline hover:bg-green-50 dark:hover:bg-green-500/10"
      >
        <span>
          {invoice.type === "CREDIT_NOTE" ? "Remboursé le" : "Payée le"} {formatDate(invoice.paidAt)}
        </span>
        <span className={invoice.paymentMethod ? "font-normal text-muted-foreground" : "font-normal text-amber-600 dark:text-amber-400"}>
          {paymentMethodLabel(invoice.paymentMethod)}
        </span>
      </button>
      <MarkPaidDialog target={open ? invoice : null} onOpenChange={setOpen} />
    </>
  )
}
