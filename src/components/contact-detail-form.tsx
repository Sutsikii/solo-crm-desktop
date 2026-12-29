import React, { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { updateContact, deleteContact, addContactNote, loadMoreContactEvents } from "@/app/actions/contacts"
import { PLATFORM } from "@/lib/platform"
import { ContactDocuments } from "@/components/contact-documents"
import { DeleteActivityButton } from "@/components/delete-activity-button"
import { ContactSpecifications } from "@/components/contact-specifications"
import type { SpecificationListItem } from "@/app/actions/specifications"
import type { DocumentItem } from "@/app/actions/documents"
import { ContactQuotes } from "@/components/contact-quotes"
import type { SerializedQuote, SerializedProduct } from "@/components/contact-quotes"
import { ContactInvoices } from "@/components/contact-invoices"
import type { SerializedInvoice, SerializedInvoiceProduct } from "@/components/contact-invoices"
import { ContactEmails } from "@/components/contact-emails"
import { ContactProjects } from "@/components/contact-projects"
import { ContactTasks } from "@/components/contact-tasks"
import type { ContactProject } from "@/app/actions/board"
import type { Task } from "@/app/actions/tasks"
import type { SerializedEmailLog, SerializedReceivedEmail } from "@/components/mail-viewer"
import { ContactTypeToggle, type ContactType } from "@/components/contact-type-toggle"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { Separator } from "@/components/ui/separator"
import { ContactStatusBadge } from "@/components/contact-status-badge"
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Mail,
  MessageSquare,
  Phone,
  Save,
  Trash2,
} from "lucide-react"
import { AddressFields, SirenField, VatNumberField } from "@/components/contact-company-fields"

interface ContactEvent {
  id: string
  type: "NOTE" | "STATUS_CHANGE" | "CREATED" | "EMAIL_SENT" | "EMAIL_RECEIVED" | "QUOTE_STATUS"
  content: string | null
  fromStatus: string | null
  toStatus: string | null
  createdAt: string
  userName: string
}

interface Contact {
  id: string
  type: ContactType
  firstName: string | null
  lastName: string | null
  email: string | null
  phone: string | null
  company: string | null
  address: string | null
  postalCode?: string | null
  city?: string | null
  country?: string | null
  siren?: string | null
  vatNumber?: string | null
  status: string
  createdAt: string
  updatedAt: string
  events: ContactEvent[]
  hasMoreEvents: boolean
}

const avatarColors: Record<string, string> = {
  LEAD: "bg-blue-100 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400",
  PROSPECT: "bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400",
  CLIENT: "bg-green-100 dark:bg-green-500/15 text-green-700 dark:text-green-400",
  INACTIVE: "bg-muted text-muted-foreground",
}

const statusLabels: Record<string, string> = {
  LEAD: "Lead",
  PROSPECT: "Prospect",
  CLIENT: "Client",
  INACTIVE: "Inactif",
}

/** Couleur du point sur la frise : seul l'événement de création ressort en vert. */
const eventDotClass: Record<ContactEvent["type"], string> = {
  NOTE: "bg-foreground/70",
  STATUS_CHANGE: "bg-amber-500",
  CREATED: "bg-emerald-500",
  EMAIL_SENT: "bg-foreground/70",
  EMAIL_RECEIVED: "bg-sky-500",
  QUOTE_STATUS: "bg-violet-500",
}

const eventLabel: Partial<Record<ContactEvent["type"], string>> = {
  STATUS_CHANGE: "Changement de statut",
  CREATED: "Contact créé",
  EMAIL_SENT: "E-mail envoyé",
  EMAIL_RECEIVED: "E-mail reçu",
  QUOTE_STATUS: "Devis",
}

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(new Date(iso))
}

function formatDateShort(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "short" }).format(new Date(iso))
}

function formatRelativeTime(iso: string) {
  const diff = Date.now() - new Date(iso).getTime()
  const minutes = Math.floor(diff / 60000)
  const hours = Math.floor(diff / 3600000)
  const days = Math.floor(diff / 86400000)

  if (minutes < 1) return "À l'instant"
  if (minutes < 60) return `il y a ${minutes} min`
  if (hours < 24) return `il y a ${hours}h`
  if (days < 7) return `il y a ${days}j`
  return formatDate(iso)
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} o`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`
}

function formatStamp(iso: string) {
  const d = new Date(iso)
  const sameDay = new Date().toDateString() === d.toDateString()
  return sameDay
    ? new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(d)
    : new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit" }).format(d)
}

function TimelineItem({
  event,
  isLast,
  onDeleted,
}: {
  event: ContactEvent
  isLast: boolean
  onDeleted: (id: string) => void
}) {
  const label = event.type === "NOTE" ? "Note" : (eventLabel[event.type] ?? "Activité")
  return (
    <div className="group grid grid-cols-[3rem_14px_1fr] gap-x-3">
      <time
        dateTime={event.createdAt}
        title={formatRelativeTime(event.createdAt)}
        className="text-muted-foreground pt-px font-mono text-[12px] leading-5"
      >
        {formatStamp(event.createdAt)}
      </time>

      <div className="relative flex justify-center">
        {!isLast && <span aria-hidden className="bg-border absolute top-3 -bottom-0.5 w-px" />}
        <span className="relative mt-[7px] flex size-[7px] items-center justify-center">
          <span className={`size-[7px] rounded-full ${eventDotClass[event.type]}`} />
        </span>
      </div>

      <div className="min-w-0 pb-5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[14px] leading-5">
            {event.type === "NOTE" ? "Commentaire perso" : eventLabel[event.type]}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {event.type !== "CREATED" && (
              <DeleteActivityButton
                eventId={event.id}
                label={label}
                preview={event.content}
                onDeleted={() => onDeleted(event.id)}
                className="-my-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              />
            )}
            <span className="text-muted-foreground text-[12px]">
              {formatRelativeTime(event.createdAt)}
            </span>
          </span>
        </div>

        {(event.type === "NOTE" || event.type === "EMAIL_SENT" || event.type === "EMAIL_RECEIVED" || event.type === "QUOTE_STATUS") && event.content && (
          <p className="text-muted-foreground mt-0.5 text-[13.5px] whitespace-pre-wrap">{event.content}</p>
        )}

        {event.type === "STATUS_CHANGE" && event.fromStatus && event.toStatus && (
          <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[12.5px]">
            <span className="text-muted-foreground line-through decoration-muted-foreground/50">
              {statusLabels[event.fromStatus] ?? event.fromStatus}
            </span>
            <ChevronRight className="text-muted-foreground/60 size-3" />
            <span className="text-emerald-700 dark:text-emerald-400">
              {statusLabels[event.toStatus] ?? event.toStatus}
            </span>
          </div>
        )}

        {event.type === "CREATED" && (
          <p className="text-muted-foreground mt-0.5 text-[13.5px]">{formatDate(event.createdAt)}</p>
        )}
      </div>
    </div>
  )
}

export function ContactDetailForm({
  contact,
  initialDocuments,
  initialQuotes,
  initialInvoices,
  initialEmails,
  initialReceivedEmails,
  initialSpecifications,
  initialTab,
  tasks,
  projects,
  products,
  invoiceProducts,
}: {
  contact: Contact
  initialDocuments: DocumentItem[]
  initialQuotes: SerializedQuote[]
  initialInvoices: SerializedInvoice[]
  initialEmails: SerializedEmailLog[]
  initialReceivedEmails: SerializedReceivedEmail[]
  initialSpecifications: SpecificationListItem[]
  initialTab?: string
  tasks: Task[]
  projects: ContactProject[]
  products: SerializedProduct[]
  invoiceProducts: SerializedInvoiceProduct[]
}) {
  const router = useRouter()
  const [activeTab, setActiveTab] = useState(initialTab ?? "informations")
  const [loading, setLoading] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [noteContent, setNoteContent] = useState("")
  const [addingNote, setAddingNote] = useState(false)
  const [contactType, setContactType] = useState<ContactType>(contact.type)

  const [events, setEvents] = useState(contact.events)
  const [hasMore, setHasMore] = useState(contact.hasMoreEvents)
  const [loadingMore, setLoadingMore] = useState(false)
  const [prevFirstId, setPrevFirstId] = useState(contact.events[0]?.id)

  const currentFirstId = contact.events[0]?.id
  if (currentFirstId !== prevFirstId) {
    setPrevFirstId(currentFirstId)
    setEvents(contact.events)
    setHasMore(contact.hasMoreEvents)
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError("")
    setSuccess(false)
    setLoading(true)
    try {
      await updateContact(contact.id, new FormData(e.currentTarget))
      setSuccess(true)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Une erreur est survenue")
    } finally {
      setLoading(false)
    }
  }

  async function handleDelete() {
    setDeleting(true)
    setError("")
    try {
      await deleteContact(contact.id)
      router.push("/dashboard/contacts")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Une erreur est survenue")
      setDeleting(false)
      setDeleteOpen(false)
    }
  }

  async function handleAddNote() {
    if (!noteContent.trim()) return
    setAddingNote(true)
    try {
      await addContactNote(contact.id, noteContent.trim())
      setNoteContent("")
      router.refresh()
    } finally {
      setAddingNote(false)
    }
  }

  function handleEventDeleted(id: string) {
    setEvents((prev) => prev.filter((e) => e.id !== id))
  }

  async function handleLoadMore() {
    setLoadingMore(true)
    try {
      const result = await loadMoreContactEvents(contact.id, events.length)
      setEvents((prev) => [...prev, ...result.events])
      setHasMore(result.hasMore)
    } finally {
      setLoadingMore(false)
    }
  }

  const initials =
    contact.firstName && contact.lastName
      ? `${contact.firstName[0]}${contact.lastName[0]}`.toUpperCase()
      : (contact.company?.[0] ?? "?").toUpperCase()
  const avatarClass = avatarColors[contact.status] ?? "bg-muted text-muted-foreground"

  const contactName =
    contact.firstName && contact.lastName
      ? `${contact.firstName} ${contact.lastName}`
      : contact.company

  // Cartes encore à traiter, hors colonnes terminées.
  const ideaCount = projects.flatMap((p) => p.cards).filter((c) => !c.isDone).length
  const recentDocs = initialDocuments.slice(0, 3)

  return (
    <div className="mx-auto w-full max-w-6xl space-y-7 px-2 pb-10 md:px-6">
      <Link
        href="/dashboard/contacts"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <ChevronLeft className="size-4" />
        Retour aux contacts
      </Link>

      <div className="flex items-start gap-4">
        <div
          className={`flex size-16 shrink-0 items-center justify-center rounded-2xl text-xl font-medium ring-4 ring-black/[0.03] dark:ring-white/[0.04] ${avatarClass}`}
        >
          {initials}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-[30px] font-light leading-tight tracking-tight">{contactName}</h1>
            <ContactStatusBadge status={contact.status} />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {contact.company && contact.firstName && (
              <span className="flex items-center gap-1.5">
                <Building2 className="size-3.5 shrink-0" />
                {contact.company}
              </span>
            )}
            {contact.email && (
              <a
                href={`mailto:${contact.email}`}
                className="flex items-center gap-1.5 hover:text-foreground transition-colors"
              >
                <Mail className="size-3.5 shrink-0" />
                {contact.email}
              </a>
            )}
            {contact.phone && (
              <a
                href={`tel:${contact.phone}`}
                className="flex items-center gap-1.5 hover:text-foreground transition-colors"
              >
                <Phone className="size-3.5 shrink-0" />
                {contact.phone}
              </a>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Contact créé le {formatDate(contact.createdAt)}
          </p>
        </div>
      </div>

      <Separator />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList variant="line">
          <TabsTrigger value="informations">Informations</TabsTrigger>
          <TabsTrigger value="taches">
            Tâches
            {tasks.some((t) => !t.done) && (
              <span
                className={`ml-1.5 rounded-full px-1.5 py-0.5 text-xs font-medium tabular-nums leading-none ${
                  tasks.some((t) => t.dueState === "overdue")
                    ? "bg-destructive/10 text-destructive"
                    : "bg-muted-foreground/10"
                }`}
              >
                {tasks.filter((t) => !t.done).length}
              </span>
            )}
          </TabsTrigger>
          {projects.length > 0 && (
            <TabsTrigger value="idees">
              Idées
              {ideaCount > 0 && (
                <span className="ml-1.5 rounded-full bg-muted-foreground/10 px-1.5 py-0.5 text-xs font-medium tabular-nums leading-none">
                  {ideaCount}
                </span>
              )}
            </TabsTrigger>
          )}
          <TabsTrigger value="devis">
            Devis
            {initialQuotes.length > 0 && (
              <span className="ml-1.5 rounded-full bg-muted-foreground/10 px-1.5 py-0.5 text-xs font-medium tabular-nums leading-none">
                {initialQuotes.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="factures">
            Factures
            {initialInvoices.length > 0 && (
              <span className="ml-1.5 rounded-full bg-muted-foreground/10 px-1.5 py-0.5 text-xs font-medium tabular-nums leading-none">
                {initialInvoices.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="cahiers">
            Cahiers des charges
            {initialSpecifications.length > 0 && (
              <span className="ml-1.5 rounded-full bg-muted-foreground/10 px-1.5 py-0.5 text-xs font-medium tabular-nums leading-none">
                {initialSpecifications.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="documents">
            Documents
            {initialDocuments.length > 0 && (
              <span className="ml-1.5 rounded-full bg-muted-foreground/10 px-1.5 py-0.5 text-xs font-medium tabular-nums leading-none">
                {initialDocuments.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="mails">
            Mails
            {initialEmails.length + initialReceivedEmails.length > 0 && (
              <span className="ml-1.5 rounded-full bg-muted-foreground/10 px-1.5 py-0.5 text-xs font-medium tabular-nums leading-none">
                {initialEmails.length + initialReceivedEmails.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="activite">Activité</TabsTrigger>
          <TabsTrigger value="parametres">Paramètres</TabsTrigger>
        </TabsList>

        {/* ── Informations ── */}
        <TabsContent value="informations" className="mt-6">
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
            <div className="lg:col-span-2">
              <form onSubmit={handleSubmit} className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Informations</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <FieldGroup>
                      <input type="hidden" name="type" value={contactType} />
                      <ContactTypeToggle value={contactType} onChange={setContactType} />

                      {contactType === "INDIVIDUAL" ? (
                        <div className="grid grid-cols-2 gap-4">
                          <Field>
                            <FieldLabel htmlFor="firstName">Prénom</FieldLabel>
                            <Input
                              id="firstName"
                              name="firstName"
                              defaultValue={contact.firstName ?? ""}
                              required
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="lastName">Nom</FieldLabel>
                            <Input
                              id="lastName"
                              name="lastName"
                              defaultValue={contact.lastName ?? ""}
                              required
                            />
                          </Field>
                        </div>
                      ) : (
                        <>
                          <Field>
                            <FieldLabel htmlFor="company">Entreprise</FieldLabel>
                            <Input
                              id="company"
                              name="company"
                              defaultValue={contact.company ?? ""}
                              required
                            />
                          </Field>
                          <SirenField defaultValue={contact.siren} />
                          <VatNumberField defaultValue={contact.vatNumber} />
                          <div className="grid grid-cols-2 gap-4">
                            <Field>
                              <FieldLabel htmlFor="firstName">Prénom</FieldLabel>
                              <Input
                                id="firstName"
                                name="firstName"
                                defaultValue={contact.firstName ?? ""}
                              />
                            </Field>
                            <Field>
                              <FieldLabel htmlFor="lastName">Nom</FieldLabel>
                              <Input
                                id="lastName"
                                name="lastName"
                                defaultValue={contact.lastName ?? ""}
                              />
                            </Field>
                          </div>
                        </>
                      )}

                      <Field>
                        <FieldLabel htmlFor="email">E-mail</FieldLabel>
                        <Input
                          id="email"
                          name="email"
                          type="email"
                          defaultValue={contact.email ?? ""}
                          required
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="phone">Téléphone</FieldLabel>
                        <Input
                          id="phone"
                          name="phone"
                          type="tel"
                          defaultValue={contact.phone ?? ""}
                        />
                      </Field>
                      <AddressFields defaults={contact} />
                      <Field>
                        <FieldLabel>Statut</FieldLabel>
                        <Select name="status" defaultValue={contact.status}>
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="LEAD">Lead</SelectItem>
                            <SelectItem value="PROSPECT">Prospect</SelectItem>
                            <SelectItem value="CLIENT">Client</SelectItem>
                            <SelectItem value="INACTIVE">Inactif</SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>
                    </FieldGroup>
                  </CardContent>
                </Card>

                {error && (
                  <div className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                    <AlertCircle className="size-4 shrink-0" />
                    {error}
                  </div>
                )}
                {success && (
                  <div className="flex items-center gap-2 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-700 dark:border-green-700 dark:bg-green-950 dark:text-green-400">
                    <CheckCircle2 className="size-4 shrink-0" />
                    Modifications enregistrées.
                  </div>
                )}

                <Button type="submit" disabled={loading}>
                  <Save className="size-4 mr-2" />
                  {loading ? "Enregistrement..." : "Enregistrer"}
                </Button>
              </form>
            </div>

            <div className="lg:col-span-3 space-y-4">
              <ContactTasks contactId={contact.id} tasks={tasks} compact onShowAll={() => setActiveTab("taches")} />

              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-sm font-medium">Documents récents</CardTitle>
                  {initialDocuments.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-auto py-0.5 px-2 text-xs text-muted-foreground"
                      onClick={() => setActiveTab("documents")}
                    >
                      Voir tous
                      <ChevronRight className="size-3 ml-0.5" />
                    </Button>
                  )}
                </CardHeader>
                <CardContent>
                  {recentDocs.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-2">Aucun document.</p>
                  ) : (
                    <ul className="divide-y">
                      {recentDocs.map((doc) => (
                        <li key={doc.id}>
                          <Link
                            href={`/dashboard/contacts/${contact.id}/documents/${doc.id}`}
                            className="flex items-center gap-3 py-2.5 hover:text-foreground text-sm transition-colors group"
                          >
                            <FileText className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground transition-colors" />
                            <span className="min-w-0 flex-1 truncate">{doc.name}</span>
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {formatFileSize(doc.size)}
                            </span>
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {formatDateShort(doc.createdAt)}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  {initialDocuments.length > 3 && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      +{initialDocuments.length - 3} document{initialDocuments.length - 3 > 1 ? "s" : ""}
                    </p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-sm font-medium">Activité récente</CardTitle>
                  {(hasMore || events.length > 4) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-auto py-0.5 px-2 text-xs text-muted-foreground"
                      onClick={() => setActiveTab("activite")}
                    >
                      Voir tout
                      <ChevronRight className="size-3 ml-0.5" />
                    </Button>
                  )}
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Textarea
                      placeholder="Ajouter une note..."
                      value={noteContent}
                      onChange={(e) => setNoteContent(e.target.value)}
                      rows={2}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                          e.preventDefault()
                          handleAddNote()
                        }
                      }}
                    />
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-muted-foreground">{PLATFORM === "macos" ? "⌘ + Entrée" : "Ctrl + Entrée"} pour envoyer</span>
                      <Button
                        type="button"
                        size="sm"
                        disabled={!noteContent.trim() || addingNote}
                        onClick={handleAddNote}
                      >
                        <MessageSquare className="size-3.5 mr-1.5" />
                        {addingNote ? "Ajout..." : "Ajouter"}
                      </Button>
                    </div>
                  </div>

                  {events.length > 0 && (
                    <>
                      <Separator />
                      <div>
                        {events.slice(0, 4).map((event, i) => (
                          <TimelineItem
                            key={event.id}
                            event={event}
                            isLast={i === Math.min(events.length, 4) - 1}
                            onDeleted={handleEventDeleted}
                          />
                        ))}
                        {(hasMore || events.length > 4) && (
                          <button
                            type="button"
                            onClick={() => setActiveTab("activite")}
                            className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                          >
                            Voir toute l’activité →
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        {/* ── Tâches ── */}
        <TabsContent value="taches" className="mt-6">
          <div className="max-w-3xl">
            <ContactTasks contactId={contact.id} tasks={tasks} />
          </div>
        </TabsContent>

        {/* ── Idées ── */}
        <TabsContent value="idees" className="mt-6">
          <ContactProjects projects={projects} />
        </TabsContent>

        {/* ── Devis ── */}
        <TabsContent value="devis" className="mt-6">
          <ContactQuotes
            contactId={contact.id}
            initialQuotes={initialQuotes}
            products={products}
            invoiceProducts={invoiceProducts}
          />
        </TabsContent>

        {/* ── Factures ── */}
        <TabsContent value="factures" className="mt-6">
          <ContactInvoices
            contactId={contact.id}
            initialInvoices={initialInvoices}
            products={invoiceProducts}
          />
        </TabsContent>

        {/* ── Cahiers des charges ── */}
        <TabsContent value="cahiers" className="mt-6">
          <ContactSpecifications
            contactId={contact.id}
            initialSpecifications={initialSpecifications}
          />
        </TabsContent>

        {/* ── Documents ── */}
        <TabsContent value="documents" className="mt-6">
          <ContactDocuments contactId={contact.id} initialDocuments={initialDocuments} />
        </TabsContent>

        {/* ── Mails ── */}
        <TabsContent value="mails" className="mt-4">
          <ContactEmails
            contactId={contact.id}
            contactEmail={contact.email}
            emails={initialEmails}
            receivedEmails={initialReceivedEmails}
          />
        </TabsContent>

        {/* ── Activité ── */}
        <TabsContent value="activite" className="mt-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Activité</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Textarea
                  placeholder="Ajouter une note..."
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  rows={3}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault()
                      handleAddNote()
                    }
                  }}
                />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">{PLATFORM === "macos" ? "⌘ + Entrée" : "Ctrl + Entrée"} pour envoyer</span>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!noteContent.trim() || addingNote}
                    onClick={handleAddNote}
                  >
                    <MessageSquare className="size-3.5 mr-1.5" />
                    {addingNote ? "Ajout..." : "Ajouter"}
                  </Button>
                </div>
              </div>

              <Separator />

              {events.length === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  Aucune activité pour le moment.
                </p>
              ) : (
                <div>
                  {events.map((event, i) => (
                    <TimelineItem
                      key={event.id}
                      event={event}
                      isLast={i === events.length - 1 && !hasMore}
                      onDeleted={handleEventDeleted}
                    />
                  ))}
                  {hasMore && (
                    <div className="flex justify-center pt-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={handleLoadMore}
                        disabled={loadingMore}
                        className="text-muted-foreground"
                      >
                        {loadingMore ? (
                          <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                        ) : (
                          <ChevronDown className="size-3.5 mr-1.5" />
                        )}
                        {loadingMore ? "Chargement..." : "Charger plus"}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Paramètres ── */}
        <TabsContent value="parametres" className="mt-6">
          <div className="max-w-lg space-y-4">
            <div>
              <h2 className="text-base font-semibold">Paramètres</h2>
              <p className="text-sm text-muted-foreground">
                Gérez les options avancées de ce contact.
              </p>
            </div>

            <Card className="border-destructive/40">
              <CardHeader>
                <CardTitle className="text-base text-destructive">Zone de danger</CardTitle>
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-4">
                <p className="text-sm text-muted-foreground">
                  La suppression est définitive et entraîne la perte de toutes les données
                  associées à ce contact.
                </p>
                <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
                  <DialogTrigger asChild>
                    <Button
                      type="button"
                      variant="destructive"
                      className="shrink-0"
                      disabled={deleting}
                    >
                      <Trash2 className="size-4 mr-2" />
                      Supprimer
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Supprimer le contact</DialogTitle>
                      <DialogDescription>
                        Êtes-vous sûr de vouloir supprimer{" "}
                        <span className="font-medium text-foreground">{contactName}</span> ? Cette
                        action est irréversible et entraîne la perte de toutes les données
                        associées.
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setDeleteOpen(false)}
                        disabled={deleting}
                      >
                        Annuler
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        onClick={handleDelete}
                        disabled={deleting}
                      >
                        <Trash2 className="size-4 mr-2" />
                        {deleting ? "Suppression..." : "Confirmer la suppression"}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
