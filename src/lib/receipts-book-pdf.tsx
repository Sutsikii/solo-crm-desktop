import { pdf } from "@react-pdf/renderer"
import { ReceiptsBookPDFDocument } from "@/components/receipts-book-pdf-document"
import type { PDFIssuerInfo } from "@/components/quote-pdf-document"
import type { ReceiptEntry } from "@/lib/receipts-book"

export async function renderReceiptsBookPdf(params: { year: number; entries: ReceiptEntry[]; issuer: PDFIssuerInfo }) {
  const blob = await pdf(<ReceiptsBookPDFDocument {...params} generatedAt={new Date()} />).toBlob()
  return new Uint8Array(await blob.arrayBuffer())
}
