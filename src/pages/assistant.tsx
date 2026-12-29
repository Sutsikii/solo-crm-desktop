// Assistant Claude : conversation sur les données du CRM.
import { useEffect, useRef } from "react"
import { Sparkles, SquarePen } from "lucide-react"
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage } from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { SidebarInset, SidebarTrigger } from "@/components/ui/sidebar"
import { Composer, Messages, SetupCard, SUGGESTIONS } from "@/components/assistant/chat"
import { assistantName, getAssistantStatus } from "@/app/actions/assistant"
import { resetConversation, sendMessage, useAssistant } from "@/lib/assistant-store"
import { usePageData } from "@/lib/data"

export default function AssistantPage() {
  const status = usePageData(() => getAssistantStatus(), [])
  const { items, busy } = useAssistant()
  const bottom = useRef<HTMLDivElement>(null)
  const configured = status?.configured ?? true
  const name = assistantName(status?.mode)

  // Suit la réponse en cours tant qu'on est en bas de la page.
  const nearBottom = useRef(true)
  useEffect(() => {
    const onScroll = () => {
      nearBottom.current = window.innerHeight + window.scrollY >= document.body.scrollHeight - 160
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])
  useEffect(() => {
    if (nearBottom.current) bottom.current?.scrollIntoView({ block: "end" })
  }, [items])

  return (
    <SidebarInset>
      <header className="bg-background/90 sticky top-0 z-10 flex h-16 shrink-0 items-center gap-2 backdrop-blur transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
        <div className="flex items-center gap-2 px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbPage>Assistant</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
        {items.length > 0 && (
          <div className="ml-auto pr-4">
            <Button variant="outline" size="sm" onClick={resetConversation} disabled={busy}>
              <SquarePen className="size-3.5 mr-1.5" />
              Nouvelle conversation
            </Button>
          </div>
        )}
      </header>

      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-6 md:px-8">
        {items.length === 0 ? (
          <div className="flex flex-1 flex-col justify-center py-10">
            <div className="bg-primary text-primary-foreground flex size-10 items-center justify-center rounded-[12px]">
              <Sparkles className="size-5" />
            </div>
            <h1 className="mt-4 text-[28px] font-light tracking-tight">Bonjour, que veux-tu savoir ?</h1>
            <p className="mt-1 text-[15px] text-muted-foreground">
              {name} lit tes contacts, devis, factures, e-mails et ton suivi fiscal pour te répondre. Il ne modifie rien.
            </p>
            {!configured ? (
              <div className="mt-6">
                <SetupCard status={status} />
              </div>
            ) : (
              <div className="mt-6 grid gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void sendMessage(s)}
                    className="rounded-xl border bg-card px-3.5 py-3 text-left text-sm transition-colors hover:bg-muted/60"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 py-6">
            <Messages items={items} name={name} />
          </div>
        )}
        <div ref={bottom} className="bg-background sticky bottom-0 pt-2 pb-5">
          <Composer disabled={!configured} name={name} />
          <p className="mt-2 text-center text-[11px] text-muted-foreground">
            {name} peut se tromper : vérifie les montants importants. Entrée pour envoyer, Maj+Entrée pour aller à la ligne.
          </p>
        </div>
      </div>
    </SidebarInset>
  )
}
