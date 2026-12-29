// Polices des factures PDF. Une facture Factur-X doit être un PDF/A-3, qui
// exige des polices incorporées : les polices standard (Helvetica) ne le sont
// pas. Liberation Sans a les mêmes dimensions qu'Helvetica (mise en page
// inchangée) ; licence SIL OFL (src/assets/fonts/OFL-LiberationSans.txt).

import { Font } from "@react-pdf/renderer"
import regularUrl from "@/assets/fonts/LiberationSans-Regular.ttf?url"
import boldUrl from "@/assets/fonts/LiberationSans-Bold.ttf?url"
import italicUrl from "@/assets/fonts/LiberationSans-Italic.ttf?url"

export const PDF_FONT = "Solo Sans"
export const PDF_FONT_BOLD = "Solo Sans Bold"

let registered = false

/** À appeler avant le rendu ; `sources` permet aux tests (Node) de passer des chemins de fichiers. */
export function registerPdfFonts(
  sources: { regular: string; bold: string; italic: string } = { regular: regularUrl, bold: boldUrl, italic: italicUrl }
) {
  if (registered) return
  registered = true
  Font.register({
    family: PDF_FONT,
    fonts: [{ src: sources.regular }, { src: sources.italic, fontStyle: "italic" }],
  })
  Font.register({ family: PDF_FONT_BOLD, src: sources.bold })
}
