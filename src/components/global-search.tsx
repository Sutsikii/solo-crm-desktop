import { useState, useEffect, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Search, User, FileText, Package, Receipt, CircleCheck, Lightbulb } from "lucide-react"
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { shortcutLabel } from "@/lib/platform"
import { Badge } from "@/components/ui/badge"
import { globalSearch, type SearchResult } from "@/app/actions/search"
import {
  formatSearchAmount,
  groupSearchResults,
  searchDetail,
  searchStatus,
  type SearchResultType,
} from "@/lib/search-results"

const SHORTCUT_LABEL = shortcutLabel("K")

const ICONS: Record<SearchResultType, typeof User> = {
  contact: User,
  invoice: Receipt,
  quote: FileText,
  task: CircleCheck,
  card: Lightbulb,
  product: Package,
}

export function GlobalSearch({ compact = false }: { compact?: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<SearchResult[]>([])
  const [isPending, startTransition] = useTransition()

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault()
        setOpen((v) => !v)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  useEffect(() => {
    if (query.length < 2) {
      setResults([])
      return
    }
    startTransition(async () => {
      const data = await globalSearch(query)
      setResults(data)
    })
  }, [query])

  function handleSelect(url: string) {
    setOpen(false)
    setQuery("")
    setResults([])
    router.push(url)
  }

  function handleOpenChange(value: boolean) {
    setOpen(value)
    if (!value) {
      setQuery("")
      setResults([])
    }
  }

  const groups = groupSearchResults(results)

  return (
    <>
      {compact ? (
        <button
          onClick={() => setOpen(true)}
          aria-label={`Rechercher (${SHORTCUT_LABEL})`}
          title={`Rechercher (${SHORTCUT_LABEL})`}
          className="text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent flex size-8 items-center justify-center rounded-lg transition-colors"
        >
          <Search className="size-[18px]" strokeWidth={1.75} />
        </button>
      ) : (
      <button
        onClick={() => setOpen(true)}
        className="text-muted-foreground hover:text-foreground flex h-9 w-full items-center gap-2.5 rounded-[10px] bg-black/[0.035] dark:bg-white/[0.05] px-2.5 text-[14px] transition-colors hover:bg-black/[0.055] dark:hover:bg-white/[0.08]"
      >
        <Search className="size-4 shrink-0 opacity-80" strokeWidth={1.75} />
        <span className="flex-1 text-left">Rechercher</span>
        <kbd className="bg-background text-muted-foreground hidden rounded-md border px-1.5 py-px font-mono text-[11px] sm:inline-block">
          {SHORTCUT_LABEL}
        </kbd>
      </button>
      )}

      <CommandDialog open={open} onOpenChange={handleOpenChange} shouldFilter={false} className="sm:max-w-xl">
        <CommandInput
          placeholder="Rechercher un contact, une facture, un devis, une tâche, une idée, un montant..."
          value={query}
          onValueChange={setQuery}
        />
        <CommandList>
          {query.length >= 2 && !isPending && results.length === 0 && (
            <CommandEmpty>Aucun résultat pour « {query} »</CommandEmpty>
          )}
          {groups.map(({ type, label, items }) => {
            const Icon = ICONS[type]
            return (
              <CommandGroup key={type} heading={label}>
                {items.map((item) => {
                  const status = searchStatus(item)
                  const detail = type === "invoice" || type === "quote" || type === "task" ? searchDetail(item) : item.subtitle
                  return (
                    <CommandItem
                      key={item.id}
                      value={`${type}-${item.id}`}
                      onSelect={() => handleSelect(item.url)}
                    >
                      <Icon className="size-4 shrink-0 text-muted-foreground" />
                      <span className={type === "task" || type === "card" ? "min-w-0 max-w-[55%] truncate font-medium" : "shrink-0 font-medium"}>{item.title}</span>
                      {detail && (
                        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{detail}</span>
                      )}
                      {!detail && <span className="flex-1" />}
                      {item.amount != null && (
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {formatSearchAmount(item.amount)}
                        </span>
                      )}
                      {status && (
                        <Badge variant={status.variant} className="shrink-0">
                          {status.label}
                        </Badge>
                      )}
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            )
          })}
        </CommandList>
      </CommandDialog>
    </>
  )
}
