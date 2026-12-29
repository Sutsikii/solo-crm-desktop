import { Badge } from "@/components/ui/badge"

export const statusLabels: Record<string, string> = {
  LEAD: "Lead",
  PROSPECT: "Prospect",
  CLIENT: "Client",
  INACTIVE: "Inactif",
}

const statusVariants = {
  LEAD: "info",
  PROSPECT: "warning",
  CLIENT: "success",
  INACTIVE: "neutral",
} as const

export function ContactStatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={statusVariants[status as keyof typeof statusVariants] ?? "neutral"}>
      {statusLabels[status] ?? status}
    </Badge>
  )
}
