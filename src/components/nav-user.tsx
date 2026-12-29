import Link from "next/link"
import { useSession } from "@/lib/auth-client"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { SidebarMenu, SidebarMenuItem } from "@/components/ui/sidebar"

function getInitials(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2)
}

/** Identité du compte du CRM, en bas de la barre latérale (l'app n'a pas de connexion) : mène aux paramètres. */
export function NavUser() {
  const { data: session } = useSession()

  if (!session?.user) return null

  const user = session.user
  const name = user.name || "Mon entreprise"

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <Link
          href="/dashboard/settings"
          className="flex items-center gap-2 rounded-md p-2 text-left text-sm transition-colors hover:bg-sidebar-accent group-data-[collapsible=icon]:p-0"
        >
          <Avatar className="h-8 w-8 rounded-lg">
            <AvatarImage src={user.image ?? undefined} alt={name} />
            <AvatarFallback className="rounded-lg">{getInitials(name)}</AvatarFallback>
          </Avatar>
          <div className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
            <span className="truncate font-medium">{name}</span>
            <span className="truncate text-xs text-muted-foreground">{user.email ?? "À configurer"}</span>
          </div>
        </Link>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
