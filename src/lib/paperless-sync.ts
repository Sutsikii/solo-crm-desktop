// Côté interface de la synchro Paperless : le backend (paperless.rs) dit quels
// documents envoyer, on rend leur PDF (react-pdf, Factur-X pour les factures et
// avoirs) et on le lui remet ; l'envoi, les nouveaux essais et les suppressions
// se font ensuite côté Rust, même si la fenêtre est fermée entre-temps.
import { listen } from "@tauri-apps/api/event"
import { getPaperlessPending, reportPaperlessError, submitPaperlessPdf, type PendingDocument } from "@/app/actions/paperless"
import { renderInvoicePdf, renderQuotePdf, type RawInvoice, type RawQuote } from "@/lib/document-pdf"
import { toPdfContact } from "@/lib/einvoice"
import { logError } from "@/lib/log"

/** Événement du backend quand des PDF sont à rendre (paperless::RENDER_EVENT). */
export const RENDER_EVENT = "paperless://render"
const BATCH = 5

let running = false
/** Rendus en échec dans cette session (document + version) : pas de nouvel essai en boucle. */
const failed = new Set<string>()
const keyOf = (d: PendingDocument) => `${d.kind}:${d.id}:${d.fingerprint}`

async function renderOne(doc: PendingDocument, issuer: Awaited<ReturnType<typeof getPaperlessPending>>["issuer"]) {
  const contact = toPdfContact(doc.document.contact as Parameters<typeof toPdfContact>[0])
  if (doc.kind === "INVOICE") {
    const { bytes, warning } = await renderInvoicePdf(doc.document as unknown as RawInvoice, contact, issuer)
    if (warning) logError("paperless", `${doc.document.number} : ${warning}`)
    return bytes
  }
  return renderQuotePdf(doc.document as unknown as RawQuote, contact, issuer)
}

/** Rend et remet au backend tous les PDF en attente, par lots. */
export async function renderPendingForPaperless() {
  if (running) return
  running = true
  try {
    for (;;) {
      const { items, issuer } = await getPaperlessPending(BATCH + failed.size)
      const todo = items.filter((d) => !failed.has(keyOf(d))).slice(0, BATCH)
      if (todo.length === 0) break
      for (const doc of todo) {
        try {
          const pdf = await renderOne(doc, issuer)
          // false : le document a changé pendant le rendu, le backend en redemandera un.
          if (!(await submitPaperlessPdf(doc, pdf))) failed.add(keyOf(doc))
        } catch (e) {
          failed.add(keyOf(doc))
          logError("paperless", e)
          await reportPaperlessError(doc.document.number, e instanceof Error ? e.message : String(e)).catch(() => {})
        }
        // Laisse respirer l'interface entre deux rendus (premier envoi de tout l'historique).
        await new Promise((r) => setTimeout(r, 50))
      }
    }
  } catch (e) {
    logError("paperless", e)
  } finally {
    running = false
  }
}

/** À monter une fois (mise en page) : écoute le backend et rattrape au démarrage. */
export function startPaperlessRenderer() {
  if (!("__TAURI_INTERNALS__" in window)) return () => {}
  let stop: (() => void) | undefined
  let cancelled = false
  listen(RENDER_EVENT, () => void renderPendingForPaperless()).then((un) => (cancelled ? un() : (stop = un)), (e) => logError("paperless", e))
  void renderPendingForPaperless()
  return () => {
    cancelled = true
    stop?.()
  }
}
