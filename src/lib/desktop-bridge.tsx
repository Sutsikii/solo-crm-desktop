// Adaptation au bureau de ce que le navigateur et le serveur Next faisaient :
//
// - les routes `/api/...` appelées par les composants (`fetch`, liens de
//   téléchargement) sont servies par les commandes Rust ;
// - les téléchargements (`<a download>`, URL blob) ouvrent la boîte de dialogue
//   « Enregistrer sous » ;
// - les liens internes `<a href="/...">` naviguent sans recharger la fenêtre, les
//   liens externes s'ouvrent dans le navigateur par défaut.
import { openUrl } from "@tauri-apps/plugin-opener"
import { call, headerValue, invalidate } from "@/lib/data"
import { logError } from "@/lib/log"
import { dayKey } from "@/lib/quote-terms"
import { notifyError } from "@/components/error-notice"

// ── Enregistrement de fichiers ──────────────────────────────────────────────

export async function saveFile(filename: string, data: Blob | Uint8Array | string) {
  const bytes =
    typeof data === "string"
      ? new TextEncoder().encode(data)
      : data instanceof Uint8Array
        ? data
        : new Uint8Array(await data.arrayBuffer())
  return call<boolean>("save_file", bytes, { headers: { "x-file-name": headerValue(filename) } })
}

/** Nom de fichier sans caractères interdits sous Windows/macOS/Linux. */
function specificationFilename(title: string) {
  // eslint-disable-next-line no-control-regex -- caractères interdits dans un nom de fichier
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").trim().slice(0, 80)
  return `${base || "cahier-des-charges"}.pdf`
}

type SpecPdfData = {
  spec: { title: string; markdown: string; updatedAt: string }
  quoteNumber: string | null
  invoiceNumber: string | null
  contact: {
    firstName: string | null
    lastName: string | null
    company: string | null
    email: string | null
    phone: string | null
    address: string | null
  }
  issuer: {
    name: string
    email: string
    legalForm: string | null
    siret: string | null
    vatNumber: string | null
    address: string | null
    phone: string | null
    website: string | null
  }
}

/** Fichiers servis par les anciennes routes GET `/api/...`. */
async function apiDownload(path: string): Promise<{ filename: string; data: Uint8Array | string }> {
  if (path === "/api/admin/db-export") {
    const json = await call<string>("db_export")
    return { filename: `solo-crm-db-${dayKey(new Date())}.json`, data: json }
  }
  if (path === "/api/admin/export-zip") {
    const { buildExportZip } = await import("@/lib/export-zip")
    const { data, filename } = await buildExportZip()
    return { filename, data }
  }
  const spec = path.match(/^\/api\/specifications\/([^/]+)\/pdf$/)
  if (spec) {
    const d = await call<SpecPdfData | null>("get_specification_pdf_data", { id: spec[1] })
    if (!d) throw new Error("Cahier des charges introuvable")
    const [{ pdf }, { SpecificationPDFDocument }] = await Promise.all([
      import("@react-pdf/renderer"),
      import("@/components/specification-pdf-document"),
    ])
    const blob = await pdf(
      <SpecificationPDFDocument
        spec={{
          title: d.spec.title,
          markdown: d.spec.markdown,
          updatedAt: d.spec.updatedAt,
          quoteNumber: d.quoteNumber,
          invoiceNumber: d.invoiceNumber,
        }}
        contact={d.contact}
        issuer={d.issuer}
      />
    ).toBlob()
    return { filename: specificationFilename(d.spec.title), data: new Uint8Array(await blob.arrayBuffer()) }
  }
  throw new Error(`Route inconnue : ${path}`)
}

/** Téléchargement d'une URL (`/api/...` ou `blob:`), comme un clic sur un lien `download`. */
export async function downloadUrl(href: string, suggestedName?: string) {
  try {
    if (href.startsWith("blob:")) {
      const blob = blobs.get(href) ?? (await (await fetch(href)).blob())
      await saveFile(suggestedName || "fichier", blob)
      return
    }
    const url = new URL(href, window.location.origin)
    const { filename, data } = await apiDownload(url.pathname)
    await saveFile(suggestedName || filename, data)
  } catch (err) {
    logError("téléchargement", err)
    notifyError(err instanceof Error ? err.message : "Téléchargement impossible")
  }
}

// Les composants révoquent l'URL blob juste après `a.click()` : on garde le Blob.
const blobs = new Map<string, Blob>()

// ── Routes POST `/api/...` ──────────────────────────────────────────────────

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

function errorResponse(err: unknown, status = 400) {
  return json({ error: err instanceof Error ? err.message : String(err) }, status)
}

const MAX_IMPORT_SIZE = 100 * 1024 * 1024 // 100 Mo

async function apiFetch(url: URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase()
  const path = url.pathname

  if (method === "GET") {
    try {
      const { data } = await apiDownload(path)
      return new Response(typeof data === "string" ? data : (data as BlobPart))
    } catch (err) {
      return errorResponse(err, 404)
    }
  }

  const docs = path.match(/^\/api\/contacts\/([^/]+)\/documents$/)
  if (docs && method === "POST") {
    const file = (init?.body as FormData | undefined)?.get("file")
    if (!(file instanceof File)) return errorResponse("Fichier manquant")
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const doc = await call("upload_document", bytes, {
        headers: {
          "x-contact-id": headerValue(docs[1]),
          "x-file-name": headerValue(file.name),
          "x-content-type": headerValue(file.type),
        },
      })
      invalidate()
      return json(doc)
    } catch (err) {
      return errorResponse(err)
    }
  }

  if (path === "/api/admin/db-import" && method === "POST") {
    const file = (init?.body as FormData | undefined)?.get("file")
    if (!(file instanceof File)) return errorResponse("Fichier manquant")
    if (file.size > MAX_IMPORT_SIZE) return errorResponse("Le fichier dépasse la taille maximale de 100 Mo")
    try {
      const result = await call("db_import", { jsonText: await file.text() })
      return json(result)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return errorResponse(message, message === "JSON illisible" ? 400 : 500)
    }
  }

  return errorResponse(`Route inconnue : ${method} ${path}`, 404)
}

// ── Installation ────────────────────────────────────────────────────────────

let navigateTo: (href: string) => void = (href) => window.location.assign(href)

export function setNavigator(fn: (href: string) => void) {
  navigateTo = fn
}

function isApi(href: string) {
  try {
    const url = new URL(href, window.location.origin)
    return url.origin === window.location.origin && url.pathname.startsWith("/api/")
  } catch {
    return false
  }
}

/** Gère un lien : renvoie true s'il a été pris en charge (téléchargement, externe, interne). */
function handleAnchor(a: HTMLAnchorElement): boolean {
  const href = a.getAttribute("href")
  if (!href || href.startsWith("#") || href.startsWith("javascript:")) return false
  if (a.hasAttribute("download") || href.startsWith("blob:") || isApi(href)) {
    void downloadUrl(a.href, a.getAttribute("download") || undefined)
    return true
  }
  const url = new URL(a.href, window.location.origin)
  if (url.protocol === "mailto:" || url.protocol === "tel:" || url.origin !== window.location.origin) {
    void openUrl(url.href)
    return true
  }
  if (a.target && a.target !== "_self") {
    navigateTo(url.pathname + url.search + url.hash)
    return true
  }
  return false
}

export function installDesktopBridge() {
  const realFetch = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    if (isApi(href)) return apiFetch(new URL(href, window.location.origin), init)
    return realFetch(input, init)
  }

  const createObjectURL = URL.createObjectURL.bind(URL)
  const revokeObjectURL = URL.revokeObjectURL.bind(URL)
  URL.createObjectURL = (obj: Blob | MediaSource) => {
    const url = createObjectURL(obj)
    if (obj instanceof Blob) blobs.set(url, obj)
    return url
  }
  URL.revokeObjectURL = (url: string) => {
    // Laisse le temps à l'enregistrement en cours de lire le Blob.
    setTimeout(() => {
      blobs.delete(url)
      revokeObjectURL(url)
    }, 60_000)
  }

  // `a.click()` sur un lien créé en mémoire (téléchargements des composants).
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (!this.isConnected && handleAnchor(this)) return
    click.call(this)
  }

  // Clics sur les liens de la page.
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const a = (e.target as Element | null)?.closest?.("a")
    if (!a || !(a instanceof HTMLAnchorElement)) return
    if (a.hasAttribute("data-discover")) return // lien React Router : déjà géré
    const href = a.getAttribute("href")
    if (!href) return
    if (handleAnchor(a)) {
      e.preventDefault()
      return
    }
    // Lien interne classique (ex. BreadcrumbLink) : navigation sans rechargement.
    const url = new URL(a.href, window.location.origin)
    if (url.origin === window.location.origin) {
      e.preventDefault()
      navigateTo(url.pathname + url.search + url.hash)
    }
  })
}
