import { pdf } from "@react-pdf/renderer"
import { ExpenseBookPDFDocument } from "@/components/expense-book-pdf-document"
import type { PDFIssuerInfo } from "@/components/quote-pdf-document"
import type { ExpenseEntry } from "@/lib/expenses"

export async function renderExpenseBookPdf(params: { year: number; entries: ExpenseEntry[]; issuer: PDFIssuerInfo }) {
  const blob = await pdf(<ExpenseBookPDFDocument {...params} generatedAt={new Date()} />).toBlob()
  return new Uint8Array(await blob.arrayBuffer())
}
