// Visuels affichés par l'assistant dans la conversation (outil show_widget).
// Les données arrivent déjà résolues par le backend (src-tauri/src/assistant/tools.rs).
import Link from "next/link"
import { ArrowUpRight, Building2, FileText, Mail, Phone, Receipt, User } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { invoiceStatusConfig, quoteStatusConfig, type InvoiceStatus, type QuoteStatus } from "@/lib/status-config"
import { cn } from "@/lib/utils"
import type { Widget } from "@/lib/assistant-store"
import { formatQuantity } from "@/lib/quantity"
import * as React from "react"
import { Archive } from "lucide-react"
import { DocumentViewer, Excerpt, Thumbnail, documentMeta } from "@/components/paperless/paperless-document"
import type { PaperlessDocument } from "@/app/actions/paperless"
import { ActionsWidget } from "@/components/assistant/actions-widget"
import type { ProposedAction } from "@/app/actions/assistant"

const eur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })
const money = (n: unknown) => eur.format(Number(n ?? 0))

function frDate(value: unknown) {
  if (typeof value !== "string" || !value) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })
}

type Tone = "neutral" | "good" | "warn" | "bad"
const toneText: Record<Tone, string> = {
  neutral: "",
  good: "text-emerald-600 dark:text-emerald-400",
  warn: "text-amber-600 dark:text-amber-400",
  bad: "text-red-600 dark:text-red-400",
}
const toneDot: Record<Tone, string> = {
  neutral: "bg-stone-300 dark:bg-stone-600",
  good: "bg-emerald-500",
  warn: "bg-amber-500",
  bad: "bg-red-500",
}

function Frame({ title, icon, action, children }: { title?: React.ReactNode; icon?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-card text-card-foreground rounded-xl border shadow-xs overflow-hidden">
      {(title || action) && (
        <div className="flex items-center gap-2 border-b px-4 py-2.5">
          {icon}
          <div className="min-w-0 flex-1 text-sm font-medium truncate">{title}</div>
          {action}
        </div>
      )}
      <div className="p-4">{children}</div>
    </div>
  )
}

function OpenButton({ href, label = "Ouvrir" }: { href?: unknown; label?: string }) {
  if (typeof href !== "string" || !href.startsWith("/dashboard")) return null
  return (
    <Button asChild size="sm" variant="outline" className="h-7 gap-1 text-xs">
      <Link href={href}>
        {label}
        <ArrowUpRight className="size-3.5" />
      </Link>
    </Button>
  )
}

const invoiceTypeLabel: Record<string, string> = {
  STANDARD: "Facture",
  DEPOSIT: "Facture d’acompte",
  BALANCE: "Facture de solde",
  CREDIT_NOTE: "Avoir",
}

type Line = { label: string; quantity: number; unitPrice: number; total: number }
type DocData = {
  number: string
  title?: string | null
  type?: string
  status: string
  issuedAt?: string
  dueDate?: string | null
  paidAt?: string | null
  total: number
  contactName?: string | null
  contactEmail?: string | null
  daysLate?: number | null
  issuer?: string | null
  href: string
  lines: Line[]
}

/** Aperçu d'une facture ou d'un devis, mis en page comme un document. */
function DocumentWidget({ doc, kind }: { doc: DocData; kind: "invoice" | "quote" }) {
  const status =
    kind === "invoice"
      ? invoiceStatusConfig[doc.status as InvoiceStatus]
      : quoteStatusConfig[doc.status as QuoteStatus]
  const label = kind === "invoice" ? invoiceTypeLabel[doc.type ?? "STANDARD"] ?? "Facture" : "Devis"
  const meta = [
    doc.issuedAt && `Émis le ${frDate(doc.issuedAt)}`,
    kind === "invoice" && doc.dueDate && !doc.paidAt && `Échéance le ${frDate(doc.dueDate)}`,
    doc.paidAt && `Payée le ${frDate(doc.paidAt)}`,
  ].filter(Boolean)
  return (
    <Frame
      icon={kind === "invoice" ? <Receipt className="size-4 text-muted-foreground" /> : <FileText className="size-4 text-muted-foreground" />}
      title={
        <span className="flex items-center gap-2">
          <span className="font-mono">{doc.number}</span>
          {status && <Badge variant={status.variant}>{status.label}</Badge>}
          {doc.daysLate ? <span className="text-xs text-red-600 dark:text-red-400">{doc.daysLate} j de retard</span> : null}
        </span>
      }
      action={<OpenButton href={doc.href} label={kind === "invoice" ? "Ouvrir la facture" : "Ouvrir le devis"} />}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="eyebrow text-muted-foreground">{label}</div>
          <div className="mt-1 text-base font-medium">{doc.contactName ?? "Contact"}</div>
          {doc.contactEmail && <div className="text-xs text-muted-foreground">{doc.contactEmail}</div>}
          {doc.title && <div className="mt-1 text-sm text-muted-foreground">{doc.title}</div>}
        </div>
        <div className="text-right">
          <div className="text-2xl font-light tabular-nums">{money(doc.total)}</div>
          <div className="text-xs text-muted-foreground">{meta.join(" · ")}</div>
        </div>
      </div>
      {doc.lines.length > 0 && (
        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="py-1.5 font-normal">Désignation</th>
              <th className="py-1.5 font-normal text-right">Qté</th>
              <th className="py-1.5 font-normal text-right">Prix unit.</th>
              <th className="py-1.5 font-normal text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {doc.lines.map((l, i) => (
              <tr key={i} className="border-b last:border-0">
                <td className="py-1.5 pr-2">{l.label}</td>
                <td className="py-1.5 text-right tabular-nums">{formatQuantity(l.quantity)}</td>
                <td className="py-1.5 text-right tabular-nums">{money(l.unitPrice)}</td>
                <td className="py-1.5 text-right tabular-nums">{money(l.total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3} className="pt-2 text-right text-xs text-muted-foreground">Total HT</td>
              <td className="pt-2 text-right font-medium tabular-nums">{money(doc.total)}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </Frame>
  )
}

type ContactData = {
  name: string
  type: string
  status: string
  email?: string | null
  phone?: string | null
  company?: string | null
  address?: string | null
  invoiceCount: number
  paidTotal: number
  dueTotal: number
  quoteCount: number
  href: string
}

const contactStatusLabel: Record<string, string> = { LEAD: "Lead", PROSPECT: "Prospect", CLIENT: "Client", INACTIVE: "Inactif" }

function ContactWidget({ c }: { c: ContactData }) {
  return (
    <Frame
      icon={c.type === "COMPANY" ? <Building2 className="size-4 text-muted-foreground" /> : <User className="size-4 text-muted-foreground" />}
      title={
        <span className="flex items-center gap-2">
          {c.name}
          <Badge variant="neutral">{contactStatusLabel[c.status] ?? c.status}</Badge>
        </span>
      }
      action={<OpenButton href={c.href} label="Ouvrir la fiche" />}
    >
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
        {c.email && (
          <span className="flex items-center gap-1.5">
            <Mail className="size-3.5" />
            {c.email}
          </span>
        )}
        {c.phone && (
          <span className="flex items-center gap-1.5">
            <Phone className="size-3.5" />
            {c.phone}
          </span>
        )}
        {c.address && <span>{c.address}</span>}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-3">
        <Stat label="Encaissé" value={money(c.paidTotal)} />
        <Stat label="Reste dû" value={money(c.dueTotal)} tone={c.dueTotal > 0 ? "warn" : "neutral"} />
        <Stat label="Factures · devis" value={`${c.invoiceCount} · ${c.quoteCount}`} />
      </div>
    </Frame>
  )
}

function Stat({ label, value, hint, tone = "neutral" }: { label: string; value: string; hint?: string | null; tone?: Tone }) {
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("mt-0.5 text-lg font-medium tabular-nums", toneText[tone])}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
    </div>
  )
}

type StatItem = { label: string; value: string; hint?: string | null; tone: Tone }
type ListItem = { title: string; subtitle?: string | null; date?: string | null; href?: string | null; tone: Tone }

function ListWidget({ title, items }: { title?: string | null; items: ListItem[] }) {
  return (
    <Frame title={title}>
      <ul className="-my-1.5 divide-y">
        {items.map((it, i) => {
          const body = (
            <div className="flex items-start gap-3 py-2">
              <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", toneDot[it.tone])} />
              <div className="min-w-0 flex-1">
                <div className="text-sm">{it.title}</div>
                {it.subtitle && <div className="text-xs text-muted-foreground">{it.subtitle}</div>}
              </div>
              {it.date && <div className={cn("shrink-0 text-xs tabular-nums text-muted-foreground", toneText[it.tone])}>{it.date}</div>}
              {it.href && <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />}
            </div>
          )
          return (
            <li key={i}>
              {it.href ? (
                <Link href={it.href} className="block rounded-md hover:bg-muted/50 -mx-2 px-2">
                  {body}
                </Link>
              ) : (
                body
              )}
            </li>
          )
        })}
      </ul>
    </Frame>
  )
}

function TableWidget({ title, columns, rows, hrefs }: { title?: string | null; columns: string[]; rows: string[][]; hrefs: (string | null)[] }) {
  return (
    <Frame title={title}>
      <div className="-m-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              {columns.map((c, i) => (
                <th key={i} className="px-4 py-2 font-normal">{c}</th>
              ))}
              {hrefs.some(Boolean) && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b last:border-0">
                {columns.map((_, j) => (
                  <td key={j} className="px-4 py-2 tabular-nums">{r[j] ?? ""}</td>
                ))}
                {hrefs.some(Boolean) && (
                  <td className="px-2 py-1 text-right">{hrefs[i] && <OpenButton href={hrefs[i]} />}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Frame>
  )
}

function ChartWidget({ title, series, unit }: { title?: string | null; series: { label: string; value: number }[]; unit?: string | null }) {
  const max = Math.max(...series.map((s) => Math.abs(s.value)), 1)
  const fmt = (v: number) =>
    unit === "€" ? money(v) : `${v.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ""}`
  return (
    <Frame title={title}>
      <div className="flex h-44 items-end gap-1.5">
        {series.map((s, i) => (
          <div key={i} className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
            <div className="text-[10px] tabular-nums text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 whitespace-nowrap">
              {fmt(s.value)}
            </div>
            <div
              className={cn("w-full max-w-10 rounded-t-[4px]", s.value < 0 ? "bg-red-400/70" : "bg-primary/80 group-hover:bg-primary")}
              style={{ height: `${Math.max((Math.abs(s.value) / max) * 100, s.value ? 2 : 0)}%` }}
              title={`${s.label} : ${fmt(s.value)}`}
            />
            <div className="w-full truncate text-center text-[11px] text-muted-foreground">{s.label}</div>
          </div>
        ))}
      </div>
    </Frame>
  )
}

/** Documents trouvés dans Paperless : vignettes cliquables, PDF ouvert dans la fenêtre. */
function PaperlessWidget({ title, documents: initial }: { title?: string | null; documents: PaperlessDocument[] }) {
  const [open, setOpen] = React.useState<PaperlessDocument | null>(null)
  const [documents, setDocuments] = React.useState(initial)
  return (
    <Frame
      title={title || `${documents.length} document${documents.length > 1 ? "s" : ""} dans Paperless`}
      icon={<Archive className="text-muted-foreground size-4" />}
      action={<OpenButton href="/dashboard/paperless" label="Paperless" />}
    >
      <div className="grid grid-cols-2 gap-2.5 @lg:grid-cols-3 @3xl:grid-cols-4">
        {documents.map((doc) => (
          <button
            key={doc.id}
            type="button"
            onClick={() => setOpen(doc)}
            className="group hover:border-primary/40 focus-visible:ring-ring/50 flex min-w-0 flex-col overflow-hidden rounded-lg border text-left transition-colors outline-none focus-visible:ring-[3px]"
            title={doc.title}
          >
            <Thumbnail id={doc.id} className="h-32 w-full border-b" />
            <div className="space-y-0.5 p-2">
              <div className="group-hover:text-primary line-clamp-2 text-xs font-medium leading-snug">{doc.title}</div>
              <div className="text-muted-foreground truncate text-[11px]">{documentMeta(doc)}</div>
              <Excerpt doc={doc} className="line-clamp-2 text-[11px]" />
            </div>
          </button>
        ))}
      </div>
      <DocumentViewer doc={open} onClose={() => setOpen(null)} onDeleted={(doc) => setDocuments((list) => list.filter((d) => d.id !== doc.id))} />
    </Frame>
  )
}

export function AssistantWidget({ widget }: { widget: Widget }) {
  const w = widget as Record<string, unknown>
  const title = (w.title as string | null) ?? undefined
  switch (widget.type) {
    case "invoice":
      return <DocumentWidget doc={w.invoice as DocData} kind="invoice" />
    case "quote":
      return <DocumentWidget doc={w.quote as DocData} kind="quote" />
    case "contact":
      return <ContactWidget c={w.contact as ContactData} />
    case "stats": {
      const items = w.items as StatItem[]
      return (
        <div className="space-y-2">
          {title && <div className="text-sm font-medium">{title}</div>}
          <div className={cn("grid gap-2", items.length >= 4 ? "grid-cols-2 @lg:grid-cols-4" : items.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
            {items.map((it, i) => (
              <div key={i} className="bg-card rounded-xl border px-3.5 py-3 shadow-xs">
                <div className="text-xs text-muted-foreground">{it.label}</div>
                <div className={cn("mt-1 text-xl font-light tabular-nums", toneText[it.tone])}>{it.value}</div>
                {it.hint && <div className="mt-0.5 text-xs text-muted-foreground">{it.hint}</div>}
              </div>
            ))}
          </div>
        </div>
      )
    }
    case "list":
      return <ListWidget title={title} items={w.items as ListItem[]} />
    case "table":
      return <TableWidget title={title} columns={w.columns as string[]} rows={w.rows as string[][]} hrefs={(w.hrefs as (string | null)[]) ?? []} />
    case "paperless":
      return <PaperlessWidget title={title} documents={(w.documents as PaperlessDocument[]) ?? []} />
    case "actions":
      return <ActionsWidget proposalId={w.proposalId as string} title={title} actions={(w.actions as ProposedAction[]) ?? []} />
    case "chart":
      return <ChartWidget title={title} series={w.series as { label: string; value: number }[]} unit={w.unit as string | null} />
    default:
      return null
  }
}
