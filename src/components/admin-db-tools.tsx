import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Archive, Database, Download, Upload, Loader2, TriangleAlert, CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { isIncompleteSnapshot, type Counts } from "@/lib/db-snapshot"

function extractError(data: unknown): string {
  if (typeof data === "object" && data !== null && "error" in data) {
    const message = (data as Record<string, unknown>).error
    if (typeof message === "string") return message
  }
  return "Import échoué"
}

function extractCounts(data: unknown): Counts | null {
  if (typeof data !== "object" || data === null) return null
  const counts = (data as Record<string, unknown>).counts
  if (typeof counts !== "object" || counts === null) return null
  return counts as Counts
}

export function AdminDbTools() {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [incomplete, setIncomplete] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [counts, setCounts] = useState<Counts | null>(null)

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files
    const picked = files && files.length > 0 ? files[0] : null
    e.target.value = ""
    if (!picked) return
    setError(null)
    setCounts(null)
    setFile(picked)
    setIncomplete(isIncompleteSnapshot(await picked.text()))
    setConfirmOpen(true)
  }

  async function handleConfirmImport() {
    if (!file) return
    setImporting(true)
    setError(null)
    const body = new FormData()
    body.append("file", file)
    try {
      const res = await fetch("/api/admin/db-import", { method: "POST", body })
      const data: unknown = await res.json()
      if (!res.ok) {
        setError(extractError(data))
        return
      }
      setCounts(extractCounts(data))
      setConfirmOpen(false)
      setFile(null)
      router.refresh()
    } catch {
      setError("Erreur réseau pendant l'import")
    } finally {
      setImporting(false)
    }
  }

  const total = counts
    ? Object.values(counts).reduce((sum, n) => sum + n, 0)
    : 0

  return (
    <div className="flex flex-col gap-6">
      <input
        ref={inputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={handleFileChange}
      />

      <div className="border rounded-lg p-5 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Download className="size-4" />
          <h2 className="font-semibold">Exporter la base</h2>
        </div>
        <p className="text-sm text-muted-foreground">
          Télécharge l&apos;intégralité de la base (utilisateurs, contacts, devis,
          factures, paramètres…) dans un fichier JSON unique, prêt à être importé
          sur une autre instance.
        </p>
        <div>
          <Button asChild>
            <a href="/api/admin/db-export" download>
              <Download className="size-4" />
              Exporter
            </a>
          </Button>
        </div>
      </div>

      <div className="border rounded-lg p-5 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Archive className="size-4" />
          <h2 className="font-semibold">Export complet (ZIP)</h2>
        </div>
        <p className="text-sm text-muted-foreground">
          Une archive propre : la sauvegarde de la base, puis un dossier par client
          avec sa fiche, ses factures et devis en PDF, ses documents et ses
          e-mails. La génération peut prendre quelques secondes.
        </p>
        <div>
          <Button asChild variant="outline">
            <a href="/api/admin/export-zip" download>
              <Archive className="size-4" />
              Exporter en ZIP
            </a>
          </Button>
        </div>
      </div>

      <div className="border rounded-lg p-5 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Upload className="size-4" />
          <h2 className="font-semibold">Importer une sauvegarde</h2>
        </div>
        <p className="text-sm text-muted-foreground">
          Remplace <span className="font-medium text-foreground">toutes</span> les
          données actuelles par celles du fichier. En cas d&apos;erreur, la base
          reste inchangée. Les documents des contacts ne sont pas dans ce fichier.
        </p>
        <div>
          <Button variant="outline" onClick={() => inputRef.current?.click()}>
            <Upload className="size-4" />
            Choisir un fichier…
          </Button>
        </div>

        {error && !confirmOpen && (
          <p className="text-sm text-destructive flex items-center gap-2">
            <TriangleAlert className="size-4 shrink-0" />
            {error}
          </p>
        )}

        {counts && (
          <div className="text-sm text-emerald-600 dark:text-emerald-500 flex items-center gap-2 border-t pt-3">
            <CheckCircle2 className="size-4 shrink-0" />
            Import réussi : {total} lignes restaurées.
          </div>
        )}
      </div>

      <Dialog open={confirmOpen} onOpenChange={(open) => !importing && setConfirmOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <TriangleAlert className="size-5 text-destructive" />
              Remplacer toute la base ?
            </DialogTitle>
            <DialogDescription>
              Toutes les données actuelles sont remplacées par le contenu de
              {file ? ` « ${file.name} »` : " ce fichier"}. Une copie de la base
              actuelle est faite juste avant : vous pourrez la restaurer depuis
              « Sauvegarde automatique ».
            </DialogDescription>
          </DialogHeader>

          {incomplete && (
            <p className="text-sm text-amber-700 dark:text-amber-400 flex gap-2">
              <TriangleAlert className="size-4 shrink-0 mt-0.5" />
              <span>
                Ce fichier vient d&apos;une ancienne version qui n&apos;exportait pas tout : les recettes hors
                CRM, les modes de règlement, les codes postaux et villes des clients et le lien entre avoirs et
                factures manqueront. Si vous en avez une, restaurez plutôt une sauvegarde automatique.
              </span>
            </p>
          )}

          {error && (
            <p className="text-sm text-destructive flex items-center gap-2">
              <TriangleAlert className="size-4 shrink-0" />
              {error}
            </p>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmOpen(false)}
              disabled={importing}
            >
              Annuler
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmImport}
              disabled={importing}
            >
              {importing ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Database className="size-4" />
              )}
              {importing ? "Import en cours…" : "Remplacer la base"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
