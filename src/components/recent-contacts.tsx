import Link from "next/link"
import type { Contact } from "@/app/actions/contacts"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { ContactStatusBadge } from "@/components/contact-status-badge"

// Données chargées par la page (anciennement un Server Component async).
export function RecentContacts({ contacts }: { contacts: Contact[] }) {
  if (contacts.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center rounded-2xl border border-dashed p-10">
        <p className="text-muted-foreground text-sm">
          Aucun contact pour le moment. Créez votre premier contact !
        </p>
      </div>
    )
  }

  return (
    <div className="bg-card overflow-hidden rounded-2xl border">
      <div className="flex items-baseline justify-between px-6 pt-5 pb-3">
        <h2 className="text-[17px] font-medium tracking-tight">Derniers contacts</h2>
        <Link
          href="/dashboard/contacts"
          className="text-muted-foreground hover:text-foreground text-[13px] transition-colors"
        >
          {contacts.length} récents · Tout voir
        </Link>
      </div>
      <div className="rule-dotted mx-6" />
      <div className="divide-border/70 divide-y px-3 py-2">
        {contacts.map((contact) => (
          <Link
            key={contact.id}
            href={`/dashboard/contacts/${contact.id}`}
            className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-muted"
          >
            <Avatar className="size-9">
              <AvatarFallback className="bg-muted text-muted-foreground text-xs font-medium">
                {contact.firstName && contact.lastName
                  ? `${contact.firstName[0]}${contact.lastName[0]}`.toUpperCase()
                  : (contact.company?.[0] ?? "?").toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0">
              <p className="text-[14px] truncate">
                {contact.firstName && contact.lastName
                  ? `${contact.firstName} ${contact.lastName}`
                  : contact.company ?? "—"}
              </p>
              <p className="text-muted-foreground text-xs truncate">
                {contact.email ?? contact.company ?? "—"}
              </p>
            </div>
            <ContactStatusBadge status={contact.status} />
          </Link>
        ))}
      </div>
    </div>
  )
}
