import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronRight, Loader2, NotebookPen, Plus } from "lucide-react"
import { createSpecification, type SpecificationListItem } from "@/app/actions/specifications"
import { Button } from "@/components/ui/button"

/** Cahiers des charges rattachés à un devis ou une facture, dans leur éditeur. */
export function LinkedSpecifications({
  contactId,
  link,
  documentNumber,
  specifications,
}: {
  contactId: string
  link: { quoteId: string } | { invoiceId: string }
  documentNumber: string
  specifications: SpecificationListItem[]
}) {
  const router = useRouter()
  const [creating, setCreating] = useState(false)

  async function handleCreate() {
    setCreating(true)
    try {
      const { id } = await createSpecification(contactId, {
        ...link,
        title: `Cahier des charges — ${documentNumber}`,
      })
      router.push(`/dashboard/contacts/${contactId}/specs/${id}`)
    } catch {
      setCreating(false)
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">Cahier des charges</h3>
        <Button type="button" variant="outline" size="sm" onClick={handleCreate} disabled={creating}>
          {creating ? (
            <Loader2 className="size-3.5 mr-1.5 animate-spin" />
          ) : (
            <Plus className="size-3.5 mr-1.5" />
          )}
          Rédiger
        </Button>
      </div>

      {specifications.length === 0 ? (
        <p className="text-xs text-muted-foreground">Aucun cahier des charges rattaché.</p>
      ) : (
        <ul className="space-y-1.5">
          {specifications.map((spec) => (
            <li key={spec.id}>
              <Link
                href={`/dashboard/contacts/${contactId}/specs/${spec.id}`}
                className="group flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-muted/50"
              >
                <NotebookPen className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{spec.title}</span>
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
