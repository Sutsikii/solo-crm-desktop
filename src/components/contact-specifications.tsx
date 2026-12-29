import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronRight, FileText, Loader2, NotebookPen, Plus, Receipt } from "lucide-react"
import { createSpecification, type SpecificationListItem } from "@/app/actions/specifications"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium" }).format(new Date(iso))
}

export function ContactSpecifications({
  contactId,
  initialSpecifications,
}: {
  contactId: string
  initialSpecifications: SpecificationListItem[]
}) {
  const router = useRouter()
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState("")

  async function handleCreate() {
    setError("")
    setCreating(true)
    try {
      const { id } = await createSpecification(contactId)
      router.push(`/dashboard/contacts/${contactId}/specs/${id}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur lors de la création")
      setCreating(false)
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">Cahiers des charges</CardTitle>
        <Button size="sm" onClick={handleCreate} disabled={creating}>
          {creating ? <Loader2 className="size-4 mr-2 animate-spin" /> : <Plus className="size-4 mr-2" />}
          Nouveau cahier des charges
        </Button>
      </CardHeader>
      <CardContent>
        {error && <p className="mb-3 text-sm text-destructive">{error}</p>}

        {initialSpecifications.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <NotebookPen className="size-8 text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground">
              Aucun cahier des charges. Rédigez le besoin du client et rattachez-le à un devis ou une facture.
            </p>
          </div>
        ) : (
          <ul className="divide-y rounded-xl border">
            {initialSpecifications.map((spec) => (
              <li key={spec.id}>
                <Link
                  href={`/dashboard/contacts/${contactId}/specs/${spec.id}`}
                  className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50"
                >
                  <NotebookPen className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{spec.title}</p>
                    <p className="text-xs text-muted-foreground">Modifié le {formatDate(spec.updatedAt)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {spec.quote && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                        <FileText className="size-3" />
                        {spec.quote.number}
                      </span>
                    )}
                    {spec.invoice && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                        <Receipt className="size-3" />
                        {spec.invoice.number}
                      </span>
                    )}
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
