// Dépenses et registre des achats (src-tauri/src/expenses.rs).
import { call, headerValue, invalidate, mutate } from "@/lib/data"
import type { PDFIssuerInfo } from "@/components/quote-pdf-document"
import type { ExpenseEntry, ParsedExpense } from "@/lib/expenses"

/** Fournisseur connu et sa dernière dépense, pour préremplir la suivante. */
export type KnownSupplier = Pick<ExpenseEntry, "supplier" | "label" | "category" | "paymentMethod">

export type ExpenseBook = {
  year: number
  /** Années ayant des dépenses, et l'année en cours ; la plus récente d'abord. */
  years: number[]
  entries: ExpenseEntry[]
  suppliers: KnownSupplier[]
  /** Recettes encaissées la même année (livre des recettes). */
  receiptsTotal: number
  issuer: PDFIssuerInfo
}

/** paidAt : « AAAA-MM-JJ » ; paymentMethod : "" = non renseigné. */
export type ExpenseInput = ParsedExpense

export async function getExpenseBook(year: number) {
  return call<ExpenseBook>("get_expense_book", { year })
}

/** Ajoute des dépenses, toutes ou aucune ; renvoie leurs identifiants. */
export async function addExpenses(entries: ExpenseInput[]) {
  return mutate<string[]>("add_expenses", { entries })
}

export async function updateExpense(id: string, data: ExpenseInput) {
  await mutate("update_expense", { id, data })
}

export async function deleteExpense(id: string) {
  await mutate("delete_expense", { id })
}

/** Joint ou remplace le justificatif (PDF ou image, 10 Mo au plus). */
export async function attachExpenseDocument(id: string, file: File) {
  await call("attach_expense_document", new Uint8Array(await file.arrayBuffer()), {
    headers: {
      "x-expense-id": headerValue(id),
      "x-file-name": headerValue(file.name),
      "x-content-type": headerValue(file.type),
    },
  })
  invalidate()
}

export async function removeExpenseDocument(id: string) {
  await mutate("remove_expense_document", { id })
}

export async function readExpenseDocument(id: string): Promise<Uint8Array> {
  return new Uint8Array(await call<ArrayBuffer>("read_expense_document", { id }))
}
