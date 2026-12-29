import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Asterisk,
  BookOpen,
  Building2,
  Archive,
  CalendarDays,
  FileText,
  Landmark,
  LayoutGrid,
  Lightbulb,
  Mail,
  Package,
  Plus,
  Receipt,
  Repeat,
  Settings2,
  Shield,
  Sparkles,
  User,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react"

import { NavUser } from "@/components/nav-user"
import { GlobalSearch } from "@/components/global-search"
import { openQuickIdea, QUICK_IDEA_LABEL } from "@/components/board/quick-idea"
import { isPaperlessEnabled } from "@/app/actions/paperless"
import { usePageData } from "@/lib/data"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
} from "@/components/ui/sidebar"

type NavItem = {
  title: string
  url: string
  icon: LucideIcon
}

const IDEAS_URL = "/dashboard/idees"

const sections: { label?: string; items: NavItem[] }[] = [
  {
    label: "Espace de travail",
    items: [
      { title: "Tableau de bord", url: "/dashboard", icon: LayoutGrid },
      { title: "Assistant", url: "/dashboard/assistant", icon: Sparkles },
      { title: "Contacts", url: "/dashboard/contacts", icon: Users },
      { title: "Entreprises", url: "/dashboard/contacts/companies", icon: Building2 },
      { title: "Particuliers", url: "/dashboard/contacts/individuals", icon: User },
      { title: "Calendrier", url: "/dashboard/calendar", icon: CalendarDays },
      { title: "Idées", url: IDEAS_URL, icon: Lightbulb },
    ],
  },
  {
    label: "Administratif",
    items: [
      { title: "Devis", url: "/dashboard/administratif/devis", icon: FileText },
      { title: "Factures", url: "/dashboard/administratif/invoices", icon: Receipt },
      { title: "Factures récurrentes", url: "/dashboard/administratif/recurrentes", icon: Repeat },
      { title: "Suivi fiscal", url: "/dashboard/administratif/fiscal", icon: Landmark },
      { title: "Livre des recettes", url: "/dashboard/administratif/recettes", icon: BookOpen },
      { title: "Dépenses", url: "/dashboard/administratif/depenses", icon: Wallet },
      { title: "Catalogue", url: "/dashboard/catalog", icon: Package },
    ],
  },
]

const adminItems: NavItem[] = [
  { title: "Administration", url: "/dashboard/admin", icon: Shield },
  { title: "Mails", url: "/dashboard/admin/mail", icon: Mail },
]

/** Onglet de recherche, visible quand Paperless est configuré (Paramètres > Paperless). */
const paperlessItem: NavItem = { title: "Paperless", url: "/dashboard/paperless", icon: Archive }

const settingsItem: NavItem = { title: "Paramètres", url: "/dashboard/settings", icon: Settings2 }

/** L'entrée active est celle dont l'URL est le plus long préfixe du chemin courant. */
function findActiveUrl(pathname: string, urls: string[]) {
  return urls
    .filter((url) => pathname === url || pathname.startsWith(`${url}/`))
    .sort((a, b) => b.length - a.length)[0]
}

function NavLink({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={item.title}
        className="text-sidebar-foreground hover:text-sidebar-accent-foreground h-9 gap-3 rounded-[10px] px-2.5 text-[14px] transition-[background-color,box-shadow,color] hover:bg-black/[0.035] dark:hover:bg-white/[0.05] data-[active=true]:bg-sidebar-accent data-[active=true]:font-normal data-[active=true]:text-sidebar-accent-foreground data-[active=true]:shadow-[0_0_0_1px_rgb(60_50_30/0.06),0_1px_2px_rgb(60_50_30/0.06)]"
      >
        <Link href={item.url}>
          <item.icon className="size-[18px]! opacity-75" strokeWidth={1.6} />
          <span>{item.title}</span>
        </Link>
      </SidebarMenuButton>
      {item.url === IDEAS_URL && (
        <SidebarMenuAction
          onClick={openQuickIdea}
          title={`Noter une idée (${QUICK_IDEA_LABEL})`}
          aria-label="Noter une idée"
          className="top-2! right-2"
        >
          <Plus />
        </SidebarMenuAction>
      )}
    </SidebarMenuItem>
  )
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <SidebarGroupLabel className="eyebrow text-sidebar-foreground/60 mt-4 mb-1 h-6 px-2.5">
      {children}
    </SidebarGroupLabel>
  )
}

export function AppSidebar({ isAdmin = false, ...props }: React.ComponentProps<typeof Sidebar> & { isAdmin?: boolean }) {
  const pathname = usePathname()
  // Relu après chaque enregistrement des Paramètres (mutate → invalidate).
  const paperless = usePageData(() => isPaperlessEnabled().catch(() => false), []) === true
  const navSections = sections.map((s) =>
    paperless && s.label === "Administratif" ? { ...s, items: [...s.items, paperlessItem] } : s
  )
  const allItems = [...navSections.flatMap((s) => s.items), settingsItem, ...(isAdmin ? adminItems : [])]
  const activeUrl = findActiveUrl(pathname, allItems.map((i) => i.url))

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader className="gap-3 px-3 pt-4 pb-1">
        <div className="flex items-center gap-2">
          <Link
            href="/dashboard"
            className="flex min-w-0 flex-1 items-center gap-2.5 px-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
          >
            <span className="bg-primary text-primary-foreground flex size-7 shrink-0 items-center justify-center rounded-[8px]">
              <Asterisk className="size-[18px]" strokeWidth={2.5} />
            </span>
            <span className="text-sidebar-accent-foreground truncate text-[15px] font-semibold tracking-tight group-data-[collapsible=icon]:hidden">
              Solo CRM
            </span>
          </Link>
          <SidebarTrigger className="text-sidebar-foreground/60 hover:text-sidebar-foreground size-8 rounded-lg hover:bg-black/[0.04] dark:hover:bg-white/[0.06] group-data-[collapsible=icon]:hidden" />
        </div>
        <div className="group-data-[collapsible=icon]:hidden">
          <GlobalSearch />
        </div>
      </SidebarHeader>

      <SidebarContent className="gap-1 px-1">
        {navSections.map((section, i) => (
          <SidebarGroup key={section.label ?? i} className="py-1">
            {section.label && <SectionLabel>{section.label}</SectionLabel>}
            <SidebarMenu className="gap-0.5">
              {section.items.map((item) => (
                <NavLink key={item.url} item={item} active={item.url === activeUrl} />
              ))}
            </SidebarMenu>
          </SidebarGroup>
        ))}

        {isAdmin && (
          <SidebarGroup className="py-1">
            <SectionLabel>Admin</SectionLabel>
            <SidebarMenu className="gap-0.5">
              {adminItems.map((item) => (
                <NavLink key={item.url} item={item} active={item.url === activeUrl} />
              ))}
            </SidebarMenu>
          </SidebarGroup>
        )}

        <SidebarGroup className="mt-auto py-1">
          <SidebarMenu className="gap-0.5">
            <NavLink item={settingsItem} active={settingsItem.url === activeUrl} />
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="px-2 pt-1 pb-3">
        <NavUser />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
