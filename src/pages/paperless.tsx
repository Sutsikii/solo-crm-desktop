// Recherche dans Paperless-ngx : /dashboard/paperless?q=texte
// Plein texte (titre, OCR, notes) + filtres correspondant, type, étiquette.
// Envoi de fichiers : bouton « Ajouter » ou glisser-déposer sur la page.
// Suppression : bouton de la visionneuse.
import * as React from "react"
import { useSearchParams } from "react-router"
import Link from "next/link"
import { ExternalLink, FileUp, Loader2, Plus, Search, SearchX, Settings2, X } from "lucide-react"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SidebarInset, SidebarTrigger } from "@/components/ui/sidebar"
import { PageLoading } from "@/components/page-loading"
import { DocumentCard, DocumentViewer } from "@/components/paperless/paperless-document"
import { UploadDialog, UploadTracker, usePaperlessUploads } from "@/components/paperless/paperless-upload"
import {
  getPaperlessFacets,
  isPaperlessEnabled,
  searchPaperless,
  type PaperlessDocument,
  type PaperlessFacet,
  type PaperlessResults,
} from "@/app/actions/paperless"
import { usePageData } from "@/lib/data"

const ALL = "all"

function FacetSelect({ label, value, options, onChange }: { label: string; value: number | null; options: PaperlessFacet[]; onChange: (v: number | null) => void }) {
  if (options.length === 0) return null
  return (
    <Select value={value === null ? ALL : String(value)} onValueChange={(v) => onChange(v === ALL ? null : Number(v))}>
      <SelectTrigger size="sm" className="max-w-[220px] min-w-[150px]" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{label} : tous</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.id} value={String(o.id)}>
            {o.color && <span className="size-2 rounded-full" style={{ background: o.color }} />}
            {o.name}
            <span className="text-muted-foreground ml-auto pl-2 text-xs tabular-nums">{o.count}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`

function PaperlessSearchView() {
  const [params, setParams] = useSearchParams()
  const query = params.get("q") ?? ""
  const num = (k: string) => (params.get(k) ? Number(params.get(k)) : null)
  const correspondent = num("correspondant")
  const documentType = num("type")
  const tag = num("etiquette")

  const [text, setText] = React.useState(query)
  const [facets, setFacets] = React.useState<Awaited<ReturnType<typeof getPaperlessFacets>> | null>(null)
  const [results, setResults] = React.useState<PaperlessResults | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [more, setMore] = React.useState(false)
  const [open, setOpen] = React.useState<PaperlessDocument | null>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const fileRef = React.useRef<HTMLInputElement>(null)
  const [reload, setReload] = React.useState(0)
  const [picked, setPicked] = React.useState<File[] | null>(null)
  const [dragging, setDragging] = React.useState(false)
  const dragDepth = React.useRef(0)
  const uploads = usePaperlessUploads(() => setReload((n) => n + 1))

  const update = React.useCallback(
    (patch: Record<string, string | number | null>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          for (const [k, v] of Object.entries(patch)) {
            if (v === null || v === "") next.delete(k)
            else next.set(k, String(v))
          }
          return next
        },
        { replace: true }
      )
    },
    [setParams]
  )

  React.useEffect(() => {
    getPaperlessFacets().then(setFacets, () => {})
  }, [])

  // Saisie → URL après une courte pause.
  React.useEffect(() => {
    if (text === query) return
    const t = setTimeout(() => update({ q: text.trim() || null }), 300)
    return () => clearTimeout(t)
  }, [text, query, update])

  React.useEffect(() => {
    let alive = true
    setLoading(true)
    searchPaperless({ query, correspondent, documentType, tag }).then(
      (r) => {
        if (!alive) return
        setResults(r)
        setError(null)
        setLoading(false)
      },
      (e: Error) => {
        if (!alive) return
        setError(e.message)
        setLoading(false)
      }
    )
    return () => {
      alive = false
    }
  }, [query, correspondent, documentType, tag, reload])

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files")

  async function loadMore() {
    if (!results) return
    setMore(true)
    try {
      const next = await searchPaperless({ query, correspondent, documentType, tag, page: results.page + 1 })
      setResults({ ...next, results: [...results.results, ...next.results] })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setMore(false)
    }
  }

  const filtered = correspondent !== null || documentType !== null || tag !== null

  return (
    <div
      className="relative flex flex-1 flex-col gap-5 p-6 pt-4"
      onDragEnter={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        dragDepth.current += 1
        setDragging(true)
      }}
      onDragOver={(e) => {
        if (hasFiles(e)) e.preventDefault()
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragging(false)
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        const files = Array.from(e.dataTransfer.files)
        if (files.length) setPicked(files)
      }}
    >
      {dragging && (
        <div className="border-primary/60 bg-background/85 pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed backdrop-blur-[2px]">
          <FileUp className="text-primary size-8" strokeWidth={1.5} />
          <div className="text-base font-medium">Déposez pour envoyer dans Paperless</div>
          <div className="text-muted-foreground text-sm">PDF, images, e-mails (.eml), texte…</div>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ""
          if (files.length) setPicked(files)
        }}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-light tracking-tight">Paperless</h1>
          <p className="text-muted-foreground mt-0.5 text-sm">
            Tous vos documents archivés : titre, texte reconnu (OCR) et notes. Glissez des fichiers ici pour les y ajouter.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {facets && (
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <a href={facets.webUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="size-3.5" />
                Ouvrir Paperless
              </a>
            </Button>
          )}
          <Button size="sm" className="gap-1.5" onClick={() => fileRef.current?.click()} title="Ou glissez-déposez des fichiers sur la page">
            <Plus className="size-3.5" />
            Ajouter des documents
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <div className="relative">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2" />
          <Input
            ref={inputRef}
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") update({ q: text.trim() || null })
            }}
            placeholder="Rechercher : facture EDF, contrat, « attestation de vigilance », assur*…"
            className="h-11 rounded-xl pr-10 pl-10 text-[15px]"
            autoComplete="off"
            spellCheck={false}
          />
          {loading ? (
            <Loader2 className="text-muted-foreground absolute top-1/2 right-3.5 size-4 -translate-y-1/2 animate-spin" />
          ) : (
            text && (
              <button
                type="button"
                aria-label="Effacer"
                className="text-muted-foreground hover:text-foreground absolute top-1/2 right-3 -translate-y-1/2 rounded p-0.5"
                onClick={() => {
                  setText("")
                  update({ q: null })
                  inputRef.current?.focus()
                }}
              >
                <X className="size-4" />
              </button>
            )
          )}
        </div>
        {facets && (
          <div className="flex flex-wrap items-center gap-2">
            <FacetSelect label="Correspondant" value={correspondent} options={facets.correspondents} onChange={(v) => update({ correspondant: v })} />
            <FacetSelect label="Type" value={documentType} options={facets.documentTypes} onChange={(v) => update({ type: v })} />
            <FacetSelect label="Étiquette" value={tag} options={facets.tags} onChange={(v) => update({ etiquette: v })} />
            {filtered && (
              <Button variant="ghost" size="sm" className="text-muted-foreground h-8" onClick={() => update({ correspondant: null, type: null, etiquette: null })}>
                Effacer les filtres
              </Button>
            )}
            {results && (
              <span className="text-muted-foreground ml-auto text-xs">
                {query ? `${plural(results.count, "résultat", "résultats")}, par pertinence` : `${plural(results.count, "document", "documents")}, les plus récents d'abord`}
              </span>
            )}
          </div>
        )}
      </div>

      {error ? (
        <div className="text-muted-foreground rounded-xl border border-dashed p-10 text-center text-sm">{error}</div>
      ) : !results ? (
        <div className="text-muted-foreground flex items-center justify-center gap-2 p-10 text-sm">
          <Loader2 className="size-4 animate-spin" />
          Recherche dans Paperless…
        </div>
      ) : results.results.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-xl border border-dashed p-10 text-center text-sm">
          <SearchX className="size-6 opacity-60" strokeWidth={1.5} />
          Aucun document ne correspond.
          {query && <span className="text-xs">Essayez un autre mot, ou un début de mot suivi de * (ex. factur*).</span>}
        </div>
      ) : (
        <>
          <div className={`grid gap-2.5 md:grid-cols-2 2xl:grid-cols-3 ${loading ? "opacity-60" : ""}`}>
            {results.results.map((doc) => (
              <DocumentCard key={doc.id} doc={doc} onOpen={setOpen} />
            ))}
          </div>
          {results.hasMore && (
            <div className="flex justify-center">
              <Button variant="outline" disabled={more} onClick={loadMore} className="gap-1.5">
                {more && <Loader2 className="size-3.5 animate-spin" />}
                Plus de résultats
              </Button>
            </div>
          )}
        </>
      )}

      <DocumentViewer
        doc={open}
        onClose={() => setOpen(null)}
        onDeleted={(doc) => {
          setResults((r) => (r ? { ...r, count: Math.max(0, r.count - 1), results: r.results.filter((d) => d.id !== doc.id) } : r))
          getPaperlessFacets().then(setFacets, () => {})
        }}
      />
      <UploadDialog
        files={picked}
        facets={facets}
        onCancel={() => setPicked(null)}
        onSend={(items, meta) => {
          setPicked(null)
          uploads.send(items, meta)
        }}
      />
      <UploadTracker items={uploads.items} onDismiss={uploads.dismiss} onOpen={setOpen} />
    </div>
  )
}

function NotConfigured() {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="max-w-sm space-y-3 text-center">
        <h1 className="text-xl font-light">Paperless n&apos;est pas configuré</h1>
        <p className="text-muted-foreground text-sm">
          Renseignez l&apos;adresse de votre serveur Paperless-ngx et un jeton d&apos;API pour chercher dans vos documents depuis Solo CRM.
        </p>
        <Button asChild size="sm" className="gap-1.5">
          <Link href="/dashboard/settings?tab=paperless">
            <Settings2 className="size-3.5" />
            Paramètres &gt; Paperless
          </Link>
        </Button>
      </div>
    </div>
  )
}

export default function PaperlessPage() {
  const enabled = usePageData(() => isPaperlessEnabled(), [])
  if (enabled === undefined) return <PageLoading />
  return (
    <SidebarInset>
      <header className="flex h-16 shrink-0 items-center gap-2 transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
        <div className="flex items-center gap-2 px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink href="/dashboard">Tableau de bord</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>Paperless</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>
      {enabled ? <PaperlessSearchView /> : <NotConfigured />}
    </SidebarInset>
  )
}
