import { Column, ColumnDef } from "@tanstack/react-table"
import {
  ArrowDown,
  ArrowUp,
  AtSign,
  Building2,
  CalendarDays,
  CircleDot,
  Phone,
  Text,
  type LucideIcon,
} from "lucide-react"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { ContactStatusBadge } from "@/components/contact-status-badge"

export type Contact = {
  id: string
  type: string
  firstName: string | null
  lastName: string | null
  email: string | null
  phone: string | null
  company: string | null
  status: string
  createdAt: string
}

function HeaderLabel({
  icon: Icon,
  label,
  column,
}: {
  icon: LucideIcon
  label: string
  column?: Column<Contact>
}) {
  const content = (
    <>
      <Icon className="size-4 shrink-0 opacity-70" strokeWidth={1.75} />
      <span>{label}</span>
    </>
  )
  if (!column) return <div className="flex items-center gap-2">{content}</div>

  const sorted = column.getIsSorted()
  return (
    <button
      type="button"
      className="hover:text-foreground flex items-center gap-2 transition-colors"
      onClick={() => column.toggleSorting(sorted === "asc")}
    >
      {content}
      {sorted === "asc" && <ArrowUp className="size-3.5" />}
      {sorted === "desc" && <ArrowDown className="size-3.5" />}
    </button>
  )
}

function SelectBox({
  checked,
  indeterminate,
  onChange,
  label,
}: {
  checked: boolean
  indeterminate?: boolean
  onChange: (value: boolean) => void
  label: string
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      ref={(el) => {
        if (el) el.indeterminate = !!indeterminate
      }}
      onChange={(e) => onChange(e.target.checked)}
      onClick={(e) => e.stopPropagation()}
      className="border-input checked:bg-primary checked:border-primary indeterminate:bg-primary indeterminate:border-primary focus-visible:ring-ring/50 relative size-[18px] shrink-0 cursor-pointer appearance-none rounded-[5px] border bg-card transition-colors focus-visible:ring-[3px] focus-visible:outline-none checked:after:absolute checked:after:top-[2px] checked:after:left-[5.5px] checked:after:h-[9px] checked:after:w-[5px] checked:after:rotate-45 checked:after:border-r-2 checked:after:border-b-2 checked:after:border-primary-foreground checked:after:content-[''] indeterminate:after:absolute indeterminate:after:top-[7.5px] indeterminate:after:left-[3.5px] indeterminate:after:h-[1.5px] indeterminate:after:w-[9px] indeterminate:after:bg-primary-foreground indeterminate:after:content-['']"
    />
  )
}

const MONTHS = ["jan.", "fév.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]

export const columns: ColumnDef<Contact>[] = [
  {
    id: "name",
    accessorFn: (row) =>
      row.firstName && row.lastName
        ? `${row.firstName} ${row.lastName}`
        : (row.company ?? ""),
    header: ({ table }) => (
      <div className="flex items-center gap-3">
        <SelectBox
          label="Tout sélectionner"
          checked={table.getIsAllPageRowsSelected()}
          indeterminate={table.getIsSomePageRowsSelected()}
          onChange={(v) => table.toggleAllPageRowsSelected(v)}
        />
        <HeaderLabel icon={Text} label="Contact" />
      </div>
    ),
    cell: ({ row }) => {
      const contact = row.original
      const hasName = contact.firstName && contact.lastName
      const initials = hasName
        ? `${contact.firstName![0]}${contact.lastName![0]}`.toUpperCase()
        : (contact.company?.[0] ?? "?").toUpperCase()
      const displayName = hasName
        ? `${contact.firstName} ${contact.lastName}`
        : contact.company ?? "—"
      return (
        <div className="flex items-center gap-3">
          <SelectBox
            label={`Sélectionner ${displayName}`}
            checked={row.getIsSelected()}
            onChange={(v) => row.toggleSelected(v)}
          />
          <Avatar className="size-6">
            <AvatarFallback
              className={`text-[10px] font-medium ${
                contact.type === "COMPANY"
                  ? "rounded-md bg-accent text-accent-foreground"
                  : "bg-sky-100 dark:bg-sky-500/15 text-sky-700 dark:text-sky-400"
              }`}
            >
              {initials}
            </AvatarFallback>
          </Avatar>
          <span className="text-foreground truncate text-sm font-medium">{displayName}</span>
        </div>
      )
    },
  },
  {
    accessorKey: "company",
    header: ({ column }) => <HeaderLabel icon={Building2} label="Entreprise" column={column} />,
    cell: ({ row }) => {
      const company = row.getValue<string | null>("company")
      return company ? (
        <Badge variant="tag">{company}</Badge>
      ) : (
        <span className="text-muted-foreground">—</span>
      )
    },
  },
  {
    accessorKey: "email",
    header: () => <HeaderLabel icon={AtSign} label="E-mail" />,
    cell: ({ row }) => {
      const email = row.getValue<string | null>("email")
      return email ? (
        <a
          href={`mailto:${email}`}
          onClick={(e) => e.stopPropagation()}
          className="text-foreground/80 hover:text-foreground decoration-foreground/30 underline underline-offset-4"
        >
          {email}
        </a>
      ) : (
        <span className="text-muted-foreground">—</span>
      )
    },
  },
  {
    accessorKey: "phone",
    header: () => <HeaderLabel icon={Phone} label="Téléphone" />,
    cell: ({ row }) =>
      row.getValue("phone") || <span className="text-muted-foreground">—</span>,
  },
  {
    accessorKey: "status",
    header: ({ column }) => <HeaderLabel icon={CircleDot} label="Statut" column={column} />,
    cell: ({ row }) => <ContactStatusBadge status={row.getValue("status")} />,
    filterFn: (row, id, value) => value === "ALL" || row.getValue(id) === value,
  },
  {
    accessorKey: "createdAt",
    header: ({ column }) => <HeaderLabel icon={CalendarDays} label="Ajouté le" column={column} />,
    cell: ({ row }) => {
      const date = new Date(row.getValue("createdAt"))
      const day = date.getUTCDate().toString().padStart(2, "0")
      return (
        <span className="text-muted-foreground tabular-nums">
          {`${day} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`}
        </span>
      )
    },
  },
]
