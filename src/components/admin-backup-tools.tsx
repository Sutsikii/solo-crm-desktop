import { useEffect, useState } from "react"
import { CheckCircle2, FolderOpen, HardDriveDownload, History, Loader2, ScrollText, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { backupNow, getBackupInfo, openBackupDir, openLogDir, restoreBackup, type Backup, type BackupInfo } from "@/app/actions/backup"

function formatSize(bytes: number | null) {
  if (bytes == null) return ""
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} Ko` : `${(bytes / 1024 / 1024).toFixed(1)} Mo`
}

function formatDateTime(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" }).format(new Date(iso))
}

function backupLabel(b: Backup) {
  return [b.date ? formatDateTime(b.date) : b.name, formatSize(b.size)].filter(Boolean).join(" · ")
}

/** Sauvegarde automatique quotidienne de la base (src-tauri/src/backup.rs). */
export function AdminBackupTools() {
  const [info, setInfo] = useState<BackupInfo | null>(null)
  const [running, setRunning] = useState(false)
  const [done, setDone] = useState(false)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [selected, setSelected] = useState("")
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    getBackupInfo().then(setInfo, (e) => setError(String(e)))
  }, [])

  function openRestore() {
    setError(null)
    setSelected(info?.backups[0]?.name ?? "")
    setRestoreOpen(true)
  }

  async function handleBackup() {
    setRunning(true)
    setDone(false)
    setError(null)
    try {
      setInfo(await backupNow())
      setDone(true)
      setTimeout(() => setDone(false), 2500)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRunning(false)
    }
  }

  async function handleRestore() {
    setRestoring(true)
    setError(null)
    try {
      await restoreBackup(selected)
      // Toutes les pages et l'assistant repartent de la base restaurée.
      window.location.reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setRestoring(false)
    }
  }

  const last = info?.last
  const chosen = info?.backups.find((b) => b.name === selected)

  return (
    <div className="border rounded-lg p-5 flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <HardDriveDownload className="size-4" />
        <h2 className="font-semibold">Sauvegarde automatique</h2>
      </div>
      <p className="text-sm text-muted-foreground">
        Une copie de la base est faite chaque jour au démarrage (puis toutes les 6 h si l&apos;app reste ouverte),
        avec les documents des contacts. Les {info?.keep ?? 30} dernières sont conservées. Dossier modifiable dans
        Paramètres &gt; Avancé.
      </p>
      {info && (
        <div className="text-sm flex flex-col gap-1">
          <span className="font-mono text-xs break-all">{info.dir}</span>
          <span className="text-muted-foreground">
            {last
              ? `Dernière : ${backupLabel(last)} · ${info.count} sauvegarde${info.count > 1 ? "s" : ""}`
              : "Aucune sauvegarde pour l'instant."}
          </span>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={handleBackup} disabled={running}>
          {running ? (
            <Loader2 className="size-4 animate-spin" />
          ) : done ? (
            <CheckCircle2 className="size-4 text-green-500" />
          ) : (
            <HardDriveDownload className="size-4" />
          )}
          {running ? "Sauvegarde…" : done ? "Sauvegardé" : "Sauvegarder maintenant"}
        </Button>
        <Button variant="outline" onClick={openRestore} disabled={!info?.backups.length}>
          <History className="size-4" />
          Restaurer…
        </Button>
        <Button variant="outline" onClick={() => openBackupDir().catch((e) => setError(String(e)))}>
          <FolderOpen className="size-4" />
          Ouvrir le dossier
        </Button>
        <Button variant="ghost" onClick={() => openLogDir().catch((e) => setError(String(e)))}>
          <ScrollText className="size-4" />
          Ouvrir le journal
        </Button>
      </div>
      {error && !restoreOpen && (
        <p className="text-sm text-destructive flex items-center gap-2">
          <TriangleAlert className="size-4 shrink-0" />
          {error}
        </p>
      )}

      <Dialog open={restoreOpen} onOpenChange={(open) => !restoring && setRestoreOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restaurer une sauvegarde</DialogTitle>
            <DialogDescription>
              Toute la base revient à l&apos;état de la sauvegarde choisie : ce qui a été ajouté ou modifié depuis
              disparaît. La base actuelle est sauvegardée juste avant, vous pourrez donc revenir en arrière.
            </DialogDescription>
          </DialogHeader>
          <Select value={selected} onValueChange={setSelected} disabled={restoring}>
            <SelectTrigger className="w-full" aria-label="Sauvegarde à restaurer">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {info?.backups.map((b) => (
                <SelectItem key={b.name} value={b.name}>
                  {backupLabel(b)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {error && (
            <p className="text-sm text-destructive flex items-center gap-2">
              <TriangleAlert className="size-4 shrink-0" />
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestoreOpen(false)} disabled={restoring}>
              Annuler
            </Button>
            <Button variant="destructive" onClick={handleRestore} disabled={restoring || !chosen}>
              {restoring ? <Loader2 className="size-4 animate-spin" /> : <History className="size-4" />}
              {restoring ? "Restauration…" : "Restaurer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
