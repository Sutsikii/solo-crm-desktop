import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import {
  ArrowLeft,
  CornerUpLeft,
  FileText,
  ImageOff,
  Inbox,
  Loader2,
  Paperclip,
  Pencil,
  Search,
  Send,
  TriangleAlert,
  UserRound,
} from "lucide-react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { applyMailTheme, readMailTheme } from "@/lib/mail-theme"
import { usePalette, useResolvedTheme } from "@/lib/theme"
import { cn } from "@/lib/utils"

export type SerializedEmailLog = {
  id: string
  kind: "INVOICE" | "QUOTE" | "TEST" | "CUSTOM" | "GMAIL" | "REMINDER"
  to: string
  subject: string
  html: string
  body: string | null
  status: "SENT" | "FAILED" | "DRAFT"
  error: string | null
  createdAt: string
}

export type SerializedReceivedEmail = {
  id: string
  fromName: string | null
  fromEmail: string
  to: string
  subject: string
  snippet: string | null
  attachments: string[]
  receivedAt: string
  /** Contact rattaché, affiché quand la liste mélange plusieurs contacts */
  contact?: { id: string; name: string }
}

/** E-mail affiché dans le visionneur, reçu (IMAP) ou envoyé (journal d'envoi). */
export type MailItem =
  | { direction: "in"; date: string; mail: SerializedReceivedEmail }
  | { direction: "out"; date: string; mail: SerializedEmailLog }

const kindLabel: Record<SerializedEmailLog["kind"], string> = {
  INVOICE: "Facture",
  QUOTE: "Devis",
  TEST: "Test",
  CUSTOM: "Message",
  GMAIL: "Depuis Gmail",
  REMINDER: "Relance",
}

export function receivedToItem(mail: SerializedReceivedEmail): MailItem {
  return { direction: "in", date: mail.receivedAt, mail }
}

export function sentToItem(mail: SerializedEmailLog): MailItem {
  return { direction: "out", date: mail.createdAt, mail }
}

function itemKey(item: MailItem) {
  return `${item.direction}:${item.mail.id}`
}

function htmlToText(html: string) {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim()
}

function snippetOf(item: MailItem) {
  if (item.direction === "in") return item.mail.snippet ?? ""
  return (item.mail.body ?? htmlToText(item.mail.html)).replace(/\s+/g, " ").slice(0, 200)
}

/** Libellé principal d'une ligne, comme Gmail : l'expéditeur, ou « À : destinataire » pour un envoi. */
function counterpart(item: MailItem) {
  if (item.direction === "in") return item.mail.fromName || item.mail.fromEmail
  return item.mail.to
}

function initialsOf(name: string) {
  const clean = name.replace(/<.*>/, "").replace(/@.*/, "").trim()
  const parts = clean.split(/[\s._-]+/).filter(Boolean)
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase()
}

const AVATAR_COLORS = [
  "bg-sky-100 dark:bg-sky-500/15 text-sky-700 dark:text-sky-400",
  "bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300",
  "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  "bg-violet-100 dark:bg-violet-500/15 text-violet-700 dark:text-violet-400",
  "bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-400",
  "bg-teal-100 dark:bg-teal-500/15 text-teal-700 dark:text-teal-400",
  "bg-orange-100 dark:bg-orange-500/15 text-orange-700 dark:text-orange-400",
  "bg-indigo-100 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-400",
]

function avatarColor(seed: string) {
  let hash = 0
  for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) | 0
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length]
}

function Avatar({ name, seed, size = "md" }: { name: string; seed: string; size?: "md" | "lg" }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full font-medium",
        size === "lg" ? "size-10 text-sm" : "size-8 text-[11px]",
        avatarColor(seed)
      )}
    >
      {initialsOf(name)}
    </span>
  )
}

/** Date compacte de la liste : heure si aujourd'hui, jour + mois dans l'année, sinon date complète. */
function formatListDate(iso: string) {
  const date = new Date(iso)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) {
    return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(date)
  }
  if (date.getFullYear() === now.getFullYear()) {
    return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(date)
  }
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "short" }).format(date)
}

function formatFullDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso))
}

const FRAME_BASE = `<base target="_blank"><style>
html,body{margin:0;padding:0;background:#fff}
body{font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222;overflow-wrap:anywhere}
img{max-width:100%;height:auto}
table{max-width:100%}
pre{white-space:pre-wrap}
</style>`

/**
 * Bloque les contenus distants d'un mail reçu (images de suivi, polices,
 * feuilles de style) tant que l'utilisateur ne les a pas autorisés. S'ajoute à
 * la CSP de l'application, dont l'iframe hérite.
 */
const BLOCK_REMOTE = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: cid: blob:; style-src 'unsafe-inline'; font-src data:">`

const REMOTE_CONTENT = /<img[^>]+src\s*=\s*["']?\s*(https?:)?\/\/|url\(\s*["']?\s*(https?:)?\/\/|background\s*=\s*["']?\s*https?:|<link[^>]+href\s*=\s*["']?\s*https?:/i

/** Le mail charge-t-il des contenus distants (images, styles) ? */
export function hasRemoteContent(html: string) {
  return REMOTE_CONTENT.test(html)
}

/**
 * Corps du mail dans une iframe isolée : pas de scripts (sandbox sans allow-scripts),
 * liens ouverts dans un nouvel onglet. allow-same-origin sert à mesurer la hauteur du
 * contenu pour que l'iframe s'affiche en entier, et à accorder ses couleurs au thème
 * (lib/mail-theme.ts) ; l'iframe reste masquée le temps de ce réglage, pour ne pas
 * flasher en blanc sur un thème sombre.
 */
function MailBody({ html, blockRemote }: { html: string; blockRemote: boolean }) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [showRemote, setShowRemote] = useState(false)
  const remote = blockRemote && hasRemoteContent(html)
  const blocked = remote && !showRemote
  const observerRef = useRef<ResizeObserver | null>(null)
  const [height, setHeight] = useState(200)
  const [themed, setThemed] = useState(false)
  const resolvedTheme = useResolvedTheme()
  const palette = usePalette()

  const applyTheme = useCallback(() => {
    const frame = frameRef.current
    const doc = frame?.contentDocument
    const theme = frame && readMailTheme(frame)
    if (doc?.body && theme) applyMailTheme(doc, theme)
  }, [])

  const handleLoad = useCallback(() => {
    const doc = frameRef.current?.contentDocument
    if (!doc?.documentElement) return
    applyTheme()
    setThemed(true)
    const measure = () => setHeight(Math.max(doc.documentElement.scrollHeight, 80))
    measure()
    // Les images chargées après coup font grandir le contenu
    observerRef.current?.disconnect()
    observerRef.current = new ResizeObserver(measure)
    observerRef.current.observe(doc.body ?? doc.documentElement)
  }, [applyTheme])

  // Changement de thème ou de palette pendant la lecture
  useEffect(() => {
    if (themed) applyTheme()
  }, [themed, applyTheme, resolvedTheme, palette])

  useEffect(() => () => observerRef.current?.disconnect(), [])

  const srcDoc = (blocked ? BLOCK_REMOTE : "") + FRAME_BASE + html
  // Nouveau contenu (images autorisées) : l'iframe se recharge, à masquer de nouveau
  const [prevSrcDoc, setPrevSrcDoc] = useState(srcDoc)
  if (srcDoc !== prevSrcDoc) {
    setPrevSrcDoc(srcDoc)
    setThemed(false)
  }

  return (
    <>
      {blocked && (
        <div className="bg-muted/60 text-muted-foreground mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-xs">
          <ImageOff className="size-4 shrink-0" aria-hidden />
          <span className="flex-1">Images distantes masquées : elles peuvent indiquer à l'expéditeur que vous avez ouvert ce mail.</span>
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setShowRemote(true)}>
            Afficher les images
          </Button>
        </div>
      )}
      <iframe
        ref={frameRef}
        srcDoc={srcDoc}
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        onLoad={handleLoad}
        style={{ height, visibility: themed ? "visible" : "hidden" }}
        className="bg-card text-card-foreground block w-full border-0"
        title="Contenu de l'e-mail"
      />
    </>
  )
}

const DESKTOP_QUERY = "(min-width: 768px)"

function subscribeDesktop(onChange: () => void) {
  const mql = window.matchMedia(DESKTOP_QUERY)
  mql.addEventListener("change", onChange)
  return () => mql.removeEventListener("change", onChange)
}

function getIsDesktop() {
  return window.matchMedia(DESKTOP_QUERY).matches
}

type Filter = "all" | "in" | "out" | "draft"

export function MailViewer({
  items,
  loadHtml,
  onEditDraft,
  onReply,
  toolbar,
  emptyLabel = "Aucun e-mail.",
  defaultFilter = "all",
  className,
}: {
  defaultFilter?: Filter
  items: MailItem[]
  /** Charge le HTML d'un mail reçu (non inclus dans la liste pour l'alléger) */
  loadHtml?: (id: string) => Promise<string>
  onEditDraft?: (mail: SerializedEmailLog) => void
  onReply?: (mail: SerializedReceivedEmail) => void
  toolbar?: React.ReactNode
  emptyLabel?: string
  className?: string
}) {
  const [filter, setFilter] = useState<Filter>(defaultFilter)
  const [query, setQuery] = useState("")
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [htmlCache, setHtmlCache] = useState<Record<string, string>>({})
  const [loadError, setLoadError] = useState<Record<string, string>>({})

  const sorted = useMemo(
    () => [...items].sort((a, b) => b.date.localeCompare(a.date)),
    [items]
  )

  const counts = useMemo(
    () => ({
      all: sorted.length,
      in: sorted.filter((i) => i.direction === "in").length,
      out: sorted.filter((i) => i.direction === "out" && i.mail.status !== "DRAFT").length,
      draft: sorted.filter((i) => i.direction === "out" && i.mail.status === "DRAFT").length,
    }),
    [sorted]
  )

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return sorted.filter((item) => {
      const isDraft = item.direction === "out" && item.mail.status === "DRAFT"
      if (filter === "in" && item.direction !== "in") return false
      if (filter === "out" && (item.direction !== "out" || isDraft)) return false
      if (filter === "draft" && !isDraft) return false
      if (!q) return true
      const haystack = [
        item.mail.subject,
        counterpart(item),
        item.direction === "in" ? item.mail.fromEmail : item.mail.to,
        snippetOf(item),
      ]
        .join(" ")
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [sorted, filter, query])

  // Sur grand écran, le volet de lecture affiche d'emblée le mail le plus récent
  const isDesktop = useSyncExternalStore(subscribeDesktop, getIsDesktop, () => false)
  const selected =
    sorted.find((i) => itemKey(i) === selectedKey) ?? (isDesktop ? (visible[0] ?? null) : null)
  const activeKey = selected ? itemKey(selected) : null

  // Charge le contenu d'un mail reçu à son ouverture
  useEffect(() => {
    if (!selected || selected.direction !== "in" || !loadHtml) return
    const id = selected.mail.id
    if (htmlCache[id] !== undefined || loadError[id]) return
    let cancelled = false
    loadHtml(id)
      .then((html) => !cancelled && setHtmlCache((c) => ({ ...c, [id]: html })))
      .catch(
        (e) =>
          !cancelled &&
          setLoadError((c) => ({ ...c, [id]: e instanceof Error ? e.message : "Erreur de chargement" }))
      )
    return () => {
      cancelled = true
    }
  }, [selected, loadHtml, htmlCache, loadError])

  const filters: { value: Filter; label: string; count: number }[] = [
    { value: "all", label: "Tous", count: counts.all },
    { value: "in", label: "Reçus", count: counts.in },
    { value: "out", label: "Envoyés", count: counts.out },
    ...(counts.draft > 0 ? [{ value: "draft" as const, label: "Brouillons", count: counts.draft }] : []),
  ]
  const showDirectionFilters = counts.in > 0 && counts.out + counts.draft > 0

  return (
    <div
      className={cn(
        "bg-card flex h-[calc(100svh-10rem)] min-h-[520px] overflow-hidden rounded-xl border",
        className
      )}
    >
      {/* Liste */}
      <div
        className={cn(
          "w-full shrink-0 flex-col border-r md:flex md:w-[340px] lg:w-[380px]",
          selected ? "hidden" : "flex"
        )}
      >
        <div className="space-y-2.5 border-b p-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Rechercher dans les e-mails"
                className="bg-muted/70 placeholder:text-muted-foreground focus:bg-background focus:ring-ring/40 h-9 w-full rounded-lg pr-3 pl-8.5 text-sm outline-none focus:ring-2"
              />
            </div>
            {toolbar}
          </div>
          {showDirectionFilters && (
            <div className="flex gap-1">
              {filters.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => setFilter(f.value)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[13px] transition-colors",
                    filter === f.value
                      ? "bg-secondary text-foreground font-medium"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted"
                  )}
                >
                  {f.label}
                  <span className="text-muted-foreground ml-1.5 tabular-nums">{f.count}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <ul className="flex-1 overflow-y-auto">
          {visible.length === 0 ? (
            <li className="text-muted-foreground flex flex-col items-center gap-2 px-6 py-16 text-center text-sm">
              <Inbox className="size-6 opacity-50" />
              {sorted.length === 0 ? emptyLabel : "Aucun résultat."}
            </li>
          ) : (
            visible.map((item) => {
              const key = itemKey(item)
              const active = key === activeKey
              const name = counterpart(item)
              const status = item.direction === "out" ? item.mail.status : null
              const hasAttachments = item.direction === "in" && item.mail.attachments.length > 0
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => setSelectedKey(key)}
                    className={cn(
                      "relative flex w-full gap-3 border-b border-border/60 px-4 py-3 text-left transition-colors",
                      active ? "bg-tag" : "hover:bg-muted/60"
                    )}
                  >
                    {active && <span className="bg-tag-foreground absolute inset-y-0 left-0 w-0.5" />}
                    <Avatar name={name} seed={name} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="text-foreground truncate text-sm font-semibold">
                          {item.direction === "out" && (
                            <span className="text-muted-foreground font-normal">À : </span>
                          )}
                          {name}
                        </span>
                        <span className="text-muted-foreground ml-auto shrink-0 text-xs tabular-nums">
                          {formatListDate(item.date)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        {status === "DRAFT" && (
                          <span className="shrink-0 text-xs font-medium text-red-600 dark:text-red-400">Brouillon</span>
                        )}
                        {status === "FAILED" && (
                          <TriangleAlert className="text-destructive size-3.5 shrink-0" />
                        )}
                        <span className="text-foreground/90 truncate text-[13px]">
                          {item.mail.subject || "(sans objet)"}
                        </span>
                        {hasAttachments && (
                          <Paperclip className="text-muted-foreground ml-auto size-3.5 shrink-0" />
                        )}
                      </div>
                      <p className="text-muted-foreground mt-0.5 line-clamp-1 text-[13px]">
                        {snippetOf(item) || " "}
                      </p>
                    </div>
                  </button>
                </li>
              )
            })
          )}
        </ul>
      </div>

      {/* Lecture */}
      <div className={cn("min-w-0 flex-1 flex-col md:flex", selected ? "flex" : "hidden")}>
        {selected ? (
          <MailReader
            key={itemKey(selected)}
            item={selected}
            html={
              selected.direction === "out"
                ? selected.mail.html
                : htmlCache[selected.mail.id] ??
                  (loadError[selected.mail.id]
                    ? `<p style="color:#b91c1c">${loadError[selected.mail.id]}</p>`
                    : null)
            }
            onBack={() => setSelectedKey(null)}
            onEditDraft={onEditDraft}
            onReply={onReply}
          />
        ) : (
          <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 text-sm">
            <Inbox className="size-8 opacity-40" />
            Sélectionnez un e-mail pour le lire
          </div>
        )}
      </div>
    </div>
  )
}

function MailReader({
  item,
  html,
  onBack,
  onEditDraft,
  onReply,
}: {
  item: MailItem
  html: string | null
  onBack: () => void
  onEditDraft?: (mail: SerializedEmailLog) => void
  onReply?: (mail: SerializedReceivedEmail) => void
}) {
  const isIn = item.direction === "in"
  const fromName = isIn ? item.mail.fromName || item.mail.fromEmail : "Moi"
  const fromEmail = isIn ? item.mail.fromEmail : null
  const status = isIn ? null : item.mail.status

  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onBack} aria-label="Retour">
          <ArrowLeft className="size-4" />
        </Button>
        <div className="ml-auto flex items-center gap-1">
          {isIn && item.mail.contact && (
            <Button variant="ghost" size="sm" asChild>
              <Link href={`/dashboard/contacts/${item.mail.contact.id}`}>
                <UserRound className="size-4" />
                {item.mail.contact.name}
              </Link>
            </Button>
          )}
          {isIn && onReply && (
            <Button variant="ghost" size="sm" onClick={() => onReply(item.mail)}>
              <CornerUpLeft className="size-4" />
              Répondre
            </Button>
          )}
          {!isIn && status === "DRAFT" && onEditDraft && (
            <Button variant="ghost" size="sm" onClick={() => onEditDraft(item.mail)}>
              <Pencil className="size-4" />
              Modifier le brouillon
            </Button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl px-6 pt-6 pb-10">
          <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
            <h2 className="text-foreground text-[22px] leading-snug font-normal tracking-tight">
              {item.mail.subject || "(sans objet)"}
            </h2>
            <div className="flex items-center gap-1.5 pt-1.5">
              {isIn ? (
                <MailLabel icon={Inbox}>Reçu</MailLabel>
              ) : (
                <>
                  <MailLabel icon={status === "DRAFT" ? FileText : Send}>
                    {status === "DRAFT" ? "Brouillon" : status === "FAILED" ? "Échec d'envoi" : "Envoyé"}
                  </MailLabel>
                  <MailLabel>{kindLabel[item.mail.kind]}</MailLabel>
                </>
              )}
            </div>
          </div>

          <div className="mt-5 flex items-start gap-3">
            <Avatar name={isIn ? fromName : "Moi"} seed={isIn ? fromName : "moi"} size="lg" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-foreground text-sm font-semibold">{fromName}</span>
                {fromEmail && fromEmail !== fromName && (
                  <span className="text-muted-foreground text-xs">&lt;{fromEmail}&gt;</span>
                )}
                <span className="text-muted-foreground ml-auto text-xs tabular-nums">
                  {formatFullDate(item.date)}
                </span>
              </div>
              <p className="text-muted-foreground mt-0.5 truncate text-xs">
                à {isIn ? item.mail.to || "moi" : item.mail.to}
              </p>
            </div>
          </div>

          {!isIn && status === "FAILED" && item.mail.error && (
            <p className="border-destructive/20 bg-destructive/5 text-destructive mt-5 flex items-start gap-2 rounded-lg border p-3 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              {item.mail.error}
            </p>
          )}

          <div className="mt-6 sm:pl-[52px]">
            {html === null ? (
              <div className="flex h-40 items-center justify-center">
                <Loader2 className="text-muted-foreground size-5 animate-spin" />
              </div>
            ) : (
              <MailBody key={item.mail.id} html={html} blockRemote={isIn} />
            )}

            {isIn && item.mail.attachments.length > 0 && (
              <div className="mt-8 border-t pt-5">
                <p className="text-muted-foreground mb-3 text-xs font-medium">
                  {item.mail.attachments.length} pièce{item.mail.attachments.length > 1 ? "s" : ""} jointe
                  {item.mail.attachments.length > 1 ? "s" : ""}
                </p>
                <div className="flex flex-wrap gap-2">
                  {item.mail.attachments.map((name, i) => (
                    <span
                      key={`${name}-${i}`}
                      className="bg-muted/50 flex max-w-60 items-center gap-2 rounded-lg border px-3 py-2 text-[13px]"
                      title={name}
                    >
                      <Paperclip className="text-muted-foreground size-3.5 shrink-0" />
                      <span className="truncate">{name}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {isIn && onReply && (
              <Button variant="outline" className="mt-8 rounded-full px-5" onClick={() => onReply(item.mail)}>
                <CornerUpLeft className="size-4" />
                Répondre
              </Button>
            )}
          </div>
        </div>
      </div>
    </>
  )
}

function MailLabel({
  icon: Icon,
  children,
}: {
  icon?: React.ComponentType<{ className?: string }>
  children: React.ReactNode
}) {
  return (
    <span className="bg-secondary text-secondary-foreground inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs">
      {Icon && <Icon className="size-3" />}
      {children}
    </span>
  )
}
