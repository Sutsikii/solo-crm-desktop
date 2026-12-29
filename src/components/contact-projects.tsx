// Onglet Idées de la fiche contact : les cartes de ses projets (tableau d'idées).
import Link from "next/link"
import type { ContactProject } from "@/app/actions/board"
import { CardMeta, ProjectDot } from "@/components/board/card-meta"

export function ContactProjects({ projects }: { projects: ContactProject[] }) {
  return (
    <div className="space-y-4">
      {projects.map((p) => (
        <section key={p.id} className="bg-card rounded-xl border p-6">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="flex min-w-0 items-center gap-2.5 text-[17px] font-medium tracking-tight">
              <ProjectDot color={p.color} className="size-2.5" />
              {p.name}
            </h2>
            <Link href={`/dashboard/idees?projet=${p.id}`} className="text-muted-foreground hover:text-foreground text-xs transition-colors">
              Voir dans le tableau →
            </Link>
          </div>
          {p.cards.length === 0 ? (
            <p className="text-muted-foreground text-sm">Aucune carte dans ce projet.</p>
          ) : (
            <ul className="divide-border/70 divide-y">
              {p.cards.map((c) => (
                <li key={c.id}>
                  <Link href={`/dashboard/idees?carte=${c.id}`} className="group flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                    <span className="min-w-40 flex-1 text-sm group-hover:underline">{c.title}</span>
                    <CardMeta card={c} isDone={c.isDone} />
                    <span className="bg-muted text-muted-foreground rounded-md px-2 py-0.5 text-xs">{c.columnName}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  )
}
