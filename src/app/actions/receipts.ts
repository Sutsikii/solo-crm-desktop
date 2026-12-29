// Livre des recettes (src-tauri/src/receipts.rs).
import { call, mutate } from "@/lib/data"
import type { ReceiptEntry } from "@/lib/receipts-book"
import type { PDFIssuerInfo } from "@/components/quote-pdf-document"
import type { PaymentMethod } from "@/lib/enums"

export type ReceiptsBook = { year: number; entries: ReceiptEntry[]; issuer: PDFIssuerInfo }

export async function getReceiptsBook(year: number) {
  return call<ReceiptsBook>("get_receipts_book", { year })
}

/** Recette hors CRM : encaissement saisi à la main (facture faite ailleurs). */
export type ExternalReceiptInput = {
  /** « AAAA-MM-JJ » */
  paidAt: string
  client: string | null
  /** Nature de la recette */
  label: string
  amount: number
  /** "" = non renseigné */
  paymentMethod: PaymentMethod | ""
  /** N° de la facture faite hors CRM */
  reference: string | null
}

/** Ajoute des recettes hors CRM, toutes ou aucune ; renvoie le nombre ajouté. */
export async function addExternalReceipts(entries: ExternalReceiptInput[]) {
  return mutate<number>("add_external_receipts", { entries })
}

export async function updateExternalReceipt(id: string, data: ExternalReceiptInput) {
  await mutate("update_external_receipt", { id, data })
}

export async function deleteExternalReceipt(id: string) {
  await mutate("delete_external_receipt", { id })
}
